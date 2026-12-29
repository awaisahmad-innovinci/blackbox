const MICRONS_PER_MM = 1000;
const MICRONS_PER_PX = 25400 / 96;
/** Printable width of an 80mm thermal roll (page box sent to the printer). */
const RECEIPT_WIDTH_MM = 72;
/** Receipt block width inside the page; the remaining space is split evenly left and right. */
const RECEIPT_CONTENT_WIDTH_MM = 70;
const MIN_RECEIPT_HEIGHT_MM = 40;

/**
 * Receipt page box. Must be a valid `size` (two lengths): an invalid one is dropped and the
 * global `@page { size: A4 }` wins, so Chromium lays the slip out on A4 and shrinks it onto the roll.
 * Width matches `widthMicrons` (72mm printable width on 80mm paper) with 0 margin so Chromium
 * never rescales horizontally or leaves gaps between seamless pages on long bills.
 */
function receiptPageStyle(heightMicrons: number): string {
  const heightMm = Math.ceil(heightMicrons / MICRONS_PER_MM);
  const page = `size: ${RECEIPT_WIDTH_MM}mm ${heightMm}mm; margin: 0;`;
  return `@media print { @page { ${page} } @page receipt { ${page} } }`;
}

/**
 * Measure the receipt's true height at print typography (72mm width, 14px bold, 1.35 line-height)
 * instead of guessing from the 11px on-screen preview, which underestimates wrapping on long bills.
 */
function measureThermalPrintHeightPx(slip: Element): number {
  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-99999px";
  host.style.top = "0";
  host.style.visibility = "hidden";
  host.style.pointerEvents = "none";
  host.style.width = `${RECEIPT_WIDTH_MM}mm`;
  host.style.maxWidth = `${RECEIPT_WIDTH_MM}mm`;
  host.style.boxSizing = "border-box";
  host.style.margin = "0";
  host.style.padding = "0";

  const clone = slip.cloneNode(true) as HTMLElement;
  clone.style.boxSizing = "border-box";
  clone.style.width = `${RECEIPT_CONTENT_WIDTH_MM}mm`;
  clone.style.maxWidth = `${RECEIPT_CONTENT_WIDTH_MM}mm`;
  clone.style.margin = "0 auto";
  clone.style.padding = "1mm 1mm 8mm 1mm";
  clone.style.fontFamily = "Arial, Helvetica, sans-serif";
  clone.style.fontSize = "11px";
  clone.style.fontWeight = "600";
  clone.style.lineHeight = "1.35";

  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    return Math.max(clone.scrollHeight, slip.scrollHeight);
  } finally {
    host.remove();
  }
}

function receiptPageHeightMicrons(slip: Element): number {
  const measuredPx = measureThermalPrintHeightPx(slip);
  const measuredMicrons = Math.ceil(measuredPx * MICRONS_PER_PX) + 30 * MICRONS_PER_MM; // + 25mm feed under the slip
  const minMicrons = MIN_RECEIPT_HEIGHT_MM * MICRONS_PER_MM;
  return Math.max(minMicrons, measuredMicrons);
}

/**
 * Print the current page. Sale and return slips use a 72mm roll page so they are not shrunk onto A4.
 * `silent`: slips go straight to the configured receipt printer (dialog if none is set).
 * Resolves to whether printing succeeded.
 */
export function printDocument(options?: { silent?: boolean }): Promise<boolean> {
  const thermal = document.querySelector("[data-thermal-receipt]");
  const heightMicrons = thermal ? receiptPageHeightMicrons(thermal) : 0;
  const style = thermal ? document.createElement("style") : null;
  if (style) {
    style.setAttribute("data-print-page", "receipt");
    style.textContent = receiptPageStyle(heightMicrons);
    document.head.appendChild(style);
  }
  const cleanup = () => {
    style?.remove();
  };
  window.addEventListener("afterprint", cleanup, { once: true });

  if (thermal && window.blackbox?.printPage) {
    return window.blackbox
      .printPage({
        // Paper = printable width (72mm on 80mm roll). Matches @page width so Chromium prints at 100% scale.
        widthMicrons: RECEIPT_WIDTH_MM * MICRONS_PER_MM,
        heightMicrons,
        silent: options?.silent,
      })
      .finally(cleanup);
  }

  window.print();
  return Promise.resolve(true);
}
