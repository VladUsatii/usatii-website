'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const {gunzipSync}=require('node:zlib');
const {boundedWasm}=require('./wasm-memory.cjs');
const OUTPUT_LIMIT=1000000;
async function javascript(config) {
  const {newQuickJSWASMModuleFromVariant,newVariant}=require(/* webpackIgnore: true */ 'quickjs-emscripten-core');
  const variant=require(/* webpackIgnore: true */ '@jitl/quickjs-wasmfile-release-sync').default;
  const binary=readFileSync(require.resolve(/* webpackIgnore: true */ '@jitl/quickjs-wasmfile-release-sync/wasm'));
  const imports=WebAssembly.Module.imports(new WebAssembly.Module(binary));
  if(imports.filter(entry=>entry.kind==='memory').length!==1)throw new Error('Unexpected runtime memory');
  const memory=new WebAssembly.Memory({initial:256,maximum:config.memoryMB*16});
  const quickjs=await newQuickJSWASMModuleFromVariant(newVariant(variant,{wasmBinary:binary,wasmMemory:memory,emscriptenModule:{print:()=>{},printErr:()=>{}}}));
  const deadline=Date.now()+config.timeoutSeconds*1000;
  const runtime=quickjs.newRuntime({memoryLimitBytes:config.memoryMB*1024*1024,maxStackSizeBytes:256*1024,interruptHandler:()=>Date.now()>deadline});
  const context=runtime.newContext();
  try {
    const library=config.dependencies?.includes('lodash@4.18.1')?readFileSync(require.resolve(/* webpackIgnore: true */ 'lodash'),'utf8'):null;
    const setup=library?`const __package={exports:{}};(function(module,exports){${library}\n})(__package,__package.exports);const require=(name)=>{if(name!=='lodash')throw new Error('Undeclared dependency');return __package.exports;};`:'';
    const wrapper=`'use strict';${setup}const inputData=${JSON.stringify(config.input)},input=inputData;const console=Object.freeze({log(){},warn(){},error(){}});const result=(function(inputData,input){${config.source}\n})(inputData,input);if(result&&typeof result.then==='function')throw new Error('Return a JSON value');const encoded=JSON.stringify({value:result===undefined?null:result});if(encoded.length>${OUTPUT_LIMIT})throw new Error('Output limit');encoded;`;
    parentPort.postMessage({type:'started'});
    const result=context.evalCode(wrapper,'automation.js');
    if(result.error){result.error.dispose();throw new Error('Guest failed');}
    try {const json=context.getString(result.value);if(json.length>OUTPUT_LIMIT)throw new Error('Output limit');return JSON.parse(json).value;}finally{result.value.dispose();}
  } finally {context.dispose();runtime.dispose();}
}
async function python(config) {
  const {WASI,File,OpenFile,Fd,PreopenDirectory,wasi:definitions}=await import(/* webpackIgnore: true */ '@bjorn3/browser_wasi_shim');
  const root=path.join(__dirname,'python');
  const binary=boundedWasm(gunzipSync(readFileSync(path.join(root,'python.wasm.gz'))),config.memoryMB*1024*1024);
  let stdout='',stderrSize=0;
  class Output extends Fd {
    constructor(error=false){super();this.error=error;}
    fd_write(bytes){if(this.error){stderrSize+=bytes.length;if(stderrSize>OUTPUT_LIMIT)throw new Error('Output limit');}else{stdout+=new TextDecoder().decode(bytes);if(stdout.length>OUTPUT_LIMIT)throw new Error('Output limit');}return {ret:0,nwritten:bytes.length};}
    fd_fdstat_get(){return {ret:0,fdstat:new definitions.Fdstat(definitions.FILETYPE_CHARACTER_DEVICE,0)};}
  }
  const script=`import json, sys, io\nMISSING = object()\ninputData = ${config.inputPresent===false?'MISSING':`json.loads(${JSON.stringify(JSON.stringify(config.input))})`}\ninput = inputData\n_source = ${JSON.stringify(config.source)}\n_scope = {"inputData": inputData, "input": inputData, "__name__": "__automation__", "MISSING": MISSING}\n_saved_stdout = sys.stdout\nsys.stdout = io.StringIO()\nexec(compile(_source, "automation.py", "exec"), _scope)\n_value = _scope.get("output", None)\nsys.stdout = _saved_stdout\n_encoded = json.dumps({"value": _value}, allow_nan=False)\nif len(_encoded) > ${OUTPUT_LIMIT}: raise ValueError("Output limit")\nprint(_encoded)\n`;
  const files=new Map([['python312.zip',new File(readFileSync(path.join(root,'python312.zip')),{readonly:true})]]);
  const wasi=new WASI(['python','-B','-S','-c',script],['PYTHONHOME=/runtime','PYTHONPATH=/runtime/python312.zip','PYTHONHASHSEED=0'],[new OpenFile(new File([],{readonly:true})),new Output(),new Output(true),new PreopenDirectory('/runtime',files)]);
  // This shim only sees an in-memory standard library. Explicitly deny every
  // mutation and cap descriptors; no host filesystem or socket is mounted.
  const imports={...wasi.wasiImport};
  for(const name of ['fd_allocate','fd_filestat_set_size','fd_filestat_set_times','path_create_directory','path_filestat_set_times','path_link','path_remove_directory','path_rename','path_symlink','path_unlink_file'])imports[name]=()=>69;
  const open=imports.path_open;imports.path_open=(...args)=>wasi.fds.length>=64?33:args[4]&9?69:open(...args);
  const instance=await WebAssembly.instantiate(binary,{wasi_snapshot_preview1:imports});
  parentPort.postMessage({type:'started'});
  const exit=wasi.start(instance.instance);if(exit!==0)throw new Error('Guest failed');
  if(stdout.length>OUTPUT_LIMIT)throw new Error('Output limit');return JSON.parse(stdout).value;
}
(async()=>{try{const value=await (workerData.language==='python'?python(workerData):javascript(workerData));parentPort.postMessage({ok:true,value});}catch{parentPort.postMessage({ok:false});}})();
