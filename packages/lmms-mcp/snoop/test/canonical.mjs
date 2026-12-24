// A canonical text form of an XML document for comparisons: elements in order, attributes sorted,
// whitespace between elements ignored.
export function canonical(node, depth = 0, skip = new Set()) {
  const lines = [];
  const walk = (element, level) => {
    const attrs = Array.from(element.attributes).filter(a => !skip.has(a.name)).map(a => `${a.name}=${JSON.stringify(a.value)}`).sort();
    lines.push(`${'  '.repeat(level)}<${element.nodeName}${attrs.length ? ' ' + attrs.join(' ') : ''}>`);
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 1) walk(child, level + 1);
      else if ((child.nodeType === 3 || child.nodeType === 4) && child.nodeValue.trim()) lines.push(`${'  '.repeat(level + 1)}"${child.nodeValue.trim()}"`);
    }
  };
  walk(node.documentElement ?? node, depth);
  return lines.join('\n');
}
