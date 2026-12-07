import "server-only";

const activeTurns=new Map();

export function registerActiveTurnController(turnId,controller){
  const id=String(turnId||"").trim();
  if(!id||!controller)throw new Error("A turn id and AbortController are required.");
  if(activeTurns.has(id))throw new Error("That AI turn is already active.");
  activeTurns.set(id,controller);
}

export function abortActiveTurn(turnId){
  const controller=activeTurns.get(String(turnId||"").trim());
  if(!controller)return false;
  controller.abort(new DOMException("Sales Expert turn cancelled.","AbortError"));
  return true;
}

export function unregisterActiveTurnController(turnId){
  activeTurns.delete(String(turnId||"").trim());
}
