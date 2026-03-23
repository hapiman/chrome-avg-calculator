(() => {
  let overlay = null;
  let selectionBox = null;
  let tooltip = null;
  let resultPanel = null;
  let startX = 0;
  let startY = 0;
  let isSelecting = false;
  let scanTimer = null;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === "start-selection") {
      startSelection();
      sendResponse({ ok: true });
    }
  });

  // ── Number scanning ──

  const NUM_RE = /(?<!\d[\-\/])(?<![:\d])\-?\d[\d,]*\.?\d*%?(?![\-\/]\d)(?!:\d)/g;

  function extractNumbers(text) {
    const matches = text.match(NUM_RE);
    if (!matches) return [];
    return matches
      .map((s) => Number(s.replace(/,/g, "").replace(/%$/, "")))
      .filter((n) => !isNaN(n));
  }

  function rectsOverlap(a, b) {
    return !(
      a.x + a.width <= b.x ||
      b.x + b.width <= a.x ||
      a.y + a.height <= b.y ||
      b.y + b.height <= a.y
    );
  }

  function scanNumbersInRect(rect) {
    const numbers = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (
            node.parentElement?.closest(
              ".avg-calc-overlay, .avg-calc-selection, .avg-calc-tooltip, .avg-calc-result-panel"
            )
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          const style = getComputedStyle(node.parentElement);
          if (style.display === "none" || style.visibility === "hidden") {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );

    let node;
    while ((node = walker.nextNode())) {
      const text = node.textContent.trim();
      if (!text) continue;

      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();

      for (const r of rects) {
        if (rectsOverlap(rect, r)) {
          numbers.push(...extractNumbers(text));
          break;
        }
      }
    }

    return numbers;
  }

  function formatTooltip(numbers) {
    if (numbers.length === 0) return "未检测到数字";
    const sum = numbers.reduce((a, b) => a + b, 0);
    const avg = sum / numbers.length;
    const r = (n) => Math.round(n * 100) / 100;
    return `${numbers.length} 个数字 · 总计 ${r(sum)} · 平均 ${r(avg)}`;
  }

  // ── Selection flow ──

  function startSelection() {
    cleanup();

    overlay = document.createElement("div");
    overlay.className = "avg-calc-overlay";

    selectionBox = document.createElement("div");
    selectionBox.className = "avg-calc-selection";
    selectionBox.style.display = "none";

    tooltip = document.createElement("div");
    tooltip.className = "avg-calc-tooltip";
    tooltip.textContent = "拖拽框选要计算的区域 · ESC 取消";
    tooltip.style.top = "12px";
    tooltip.style.left = "50%";
    tooltip.style.transform = "translateX(-50%)";

    document.body.appendChild(overlay);
    document.body.appendChild(selectionBox);
    document.body.appendChild(tooltip);

    overlay.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
  }

  function onMouseDown(e) {
    e.preventDefault();
    startX = e.clientX;
    startY = e.clientY;
    isSelecting = true;

    selectionBox.style.left = startX + "px";
    selectionBox.style.top = startY + "px";
    selectionBox.style.width = "0px";
    selectionBox.style.height = "0px";
    selectionBox.style.display = "block";

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  }

  function onMouseMove(e) {
    if (!isSelecting) return;
    const x = Math.min(e.clientX, startX);
    const y = Math.min(e.clientY, startY);
    const w = Math.abs(e.clientX - startX);
    const h = Math.abs(e.clientY - startY);

    selectionBox.style.left = x + "px";
    selectionBox.style.top = y + "px";
    selectionBox.style.width = w + "px";
    selectionBox.style.height = h + "px";

    // Throttled live scan
    if (!scanTimer) {
      scanTimer = setTimeout(() => {
        scanTimer = null;
        if (!isSelecting || !tooltip) return;
        const nums = scanNumbersInRect({ x, y, width: w, height: h });
        tooltip.textContent = formatTooltip(nums);
        tooltip.style.top = Math.max(0, y - 30) + "px";
        tooltip.style.left = x + "px";
        tooltip.style.transform = "none";
      }, 80);
    } else {
      tooltip.style.top = Math.max(0, y - 30) + "px";
      tooltip.style.left = x + "px";
      tooltip.style.transform = "none";
    }
  }

  function onMouseUp(e) {
    if (!isSelecting) return;
    isSelecting = false;
    clearTimeout(scanTimer);
    scanTimer = null;
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);

    const rect = {
      x: Math.min(e.clientX, startX),
      y: Math.min(e.clientY, startY),
      width: Math.abs(e.clientX - startX),
      height: Math.abs(e.clientY - startY),
    };

    if (rect.width < 10 || rect.height < 10) {
      cleanup();
      return;
    }

    // Final scan & show result panel
    const numbers = scanNumbersInRect(rect);

    // Remove overlay + tooltip, keep selection box
    if (overlay) {
      overlay.style.background = "transparent";
      overlay.style.cursor = "default";
    }
    if (tooltip) {
      tooltip.remove();
      tooltip = null;
    }

    showResultPanel(rect, numbers);

    // Click outside to dismiss
    setTimeout(() => {
      document.addEventListener("mousedown", dismissOnClick, { once: true });
    }, 200);
  }

  // ── Result panel ──

  function showResultPanel(rect, numbers) {
    if (resultPanel) resultPanel.remove();

    resultPanel = document.createElement("div");
    resultPanel.className = "avg-calc-result-panel";

    if (numbers.length === 0) {
      resultPanel.innerHTML =
        '<div class="avg-calc-result-empty">选区内未检测到数字</div>';
    } else {
      const sum = numbers.reduce((a, b) => a + b, 0);
      const avg = sum / numbers.length;
      const r = (n) => Math.round(n * 10000) / 10000;

      resultPanel.innerHTML =
        '<div class="avg-calc-result-header">' +
        numbers.length +
        " 个数字</div>" +
        '<table class="avg-calc-result-table">' +
        "<tr><td>总数</td><td>" + escapeHtml(String(r(sum))) + "</td></tr>" +
        "<tr><td>平均数</td><td>" + escapeHtml(String(r(avg))) + "</td></tr>" +
        "</table>" +
        '<div class="avg-calc-result-hint">点击任意位置关闭</div>';
    }

    // Position: prefer right of selection, fallback left
    const panelWidth = 190;
    const margin = 10;
    let left = rect.x + rect.width + margin;
    if (left + panelWidth > window.innerWidth) {
      left = rect.x - panelWidth - margin;
    }
    if (left < 0) left = margin;

    let top = rect.y;
    if (top + 140 > window.innerHeight) {
      top = Math.max(margin, window.innerHeight - 150);
    }

    resultPanel.style.left = left + "px";
    resultPanel.style.top = top + "px";

    document.body.appendChild(resultPanel);
  }

  function dismissOnClick(e) {
    if (resultPanel && resultPanel.contains(e.target)) {
      document.addEventListener("mousedown", dismissOnClick, { once: true });
      return;
    }
    cleanup();
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      cleanup();
    }
  }

  function cleanup() {
    isSelecting = false;
    clearTimeout(scanTimer);
    scanTimer = null;
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
    document.removeEventListener("keydown", onKeyDown);
    overlay?.remove();
    selectionBox?.remove();
    tooltip?.remove();
    resultPanel?.remove();
    overlay = null;
    selectionBox = null;
    tooltip = null;
    resultPanel = null;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }
})();
