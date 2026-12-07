// Wrap stable groups in the markdown tree instead of animating the entire
// message on each token. Code and formattable whitespace stay untouched.
export function streamingTextReveal({ streaming = false } = {}) {
  return (tree) => {
    if (!streaming) return;
    function visit(node, protectedContent = false) {
      const protectedNode = protectedContent || ["pre", "code", "script", "style"].includes(node.tagName);
      if (!node.children || protectedNode) return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || !child.value.trim()) {
          visit(child, protectedNode);
          return [child];
        }
        const groups = child.value.match(/(?:\s*\S+){1,4}\s*/g) || [child.value];
        return groups.map((value) => ({ type: "element", tagName: "span", properties: streaming ? { className: ["ai-stream-reveal"] } : {}, children: [{ type: "text", value }] }));
      });
    }
    visit(tree);
  };
}
