(() => {
  "use strict";
  const cleanChars = s => String(s ?? "")
    .replace(/[·|\\]/g, " / ")
    .replace(/×/g, "x")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, "-")
    .replace(/…/g, "...")
    .replace(/•/g, "-")
    .replace(/©/g, "(C)")
    .replace(/®/g, "(R)")
    .replace(/™/g, "TM")
    .replace(/¥/g, "CNY ")
    .replace(/↻/g, "R")
    .replace(/(\d)\s*°\s*([NSEW])/g, "$1 $2")
    .replace(/°C/g, " degC")
    .replace(/°/g, "deg");

  function sanitize(root = document.body) {
    const skip = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT"]);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(node => {
      const p = node.parentElement;
      if (!p || skip.has(p.tagName) || p.closest(".sym")) return;
      const next = cleanChars(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
    });
  }
  sanitize();
})();
