import * as pdfjsLib from "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs";

const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("file-input");
const fileNameEl = document.getElementById("file-name");
const statusBar = document.getElementById("status-bar");
const progressFill = document.getElementById("progress-fill");
const progressText = document.getElementById("progress-text");
const errorBanner = document.getElementById("error-banner");
const summaryPanel = document.getElementById("summary-panel");
const processedCountEl = document.getElementById("processed-count");
const skippedCountEl = document.getElementById("skipped-count");
const pageSizeInfoEl = document.getElementById("page-size-info");
const downloadBtn = document.getElementById("download-btn");
const previewSection = document.getElementById("preview-section");
const prevPageBtn = document.getElementById("prev-page-btn");
const nextPageBtn = document.getElementById("next-page-btn");
const pageIndicator = document.getElementById("page-indicator");
const pageOrderBadge = document.getElementById("page-order-badge");
const originalCanvas = document.getElementById("original-canvas");
const modifiedCanvas = document.getElementById("modified-canvas");

const state = {
  originalPdfDoc: null,
  modifiedPdfDoc: null,
  downloadUrl: null,
  outputFileName: "meesho-labels-barcoded.pdf",
  pageResults: [],
  currentPage: 1,
  totalPages: 0,
  renderToken: 0,
};

function normalizeItems(items) {
  return items
    .filter((item) => item.str && item.str.trim().length > 0)
    .map((item) => ({
      str: item.str.trim(),
      x: item.transform[4],
      y: item.transform[5],
      width: item.width || 0,
      height: item.height || Math.abs(item.transform[3]) || 10,
    }));
}

function findOrderNoHeader(items) {
  const direct = items.find((item) => /^Order\s*No\.?$/i.test(item.str));
  if (direct) {
    return {
      x: direct.x,
      y: direct.y,
      right: direct.x + direct.width,
    };
  }

  for (const item of items) {
    if (!/^Order$/i.test(item.str)) continue;
    const neighbor = items.find(
      (other) =>
        other !== item &&
        /^No\.?$/i.test(other.str) &&
        Math.abs(other.y - item.y) <= 4 &&
        other.x >= item.x &&
        other.x - (item.x + item.width) <= 14
    );
    if (neighbor) {
      return {
        x: item.x,
        y: item.y,
        right: neighbor.x + neighbor.width,
      };
    }
  }
  return null;
}

function extractOrderNoTarget(rawItems, pageWidth) {
  const items = normalizeItems(rawItems);
  const orderHeader = findOrderNoHeader(items);
  if (!orderHeader) return null;

  const candidates = items
    .filter(
      (item) =>
        item.y < orderHeader.y - 3 &&
        item.y > orderHeader.y - 30 &&
        item.x >= orderHeader.x - 32 &&
        item.x <= orderHeader.x + 150 &&
        /^[A-Za-z0-9_-]{6,}$/.test(item.str)
    )
    .sort((a, b) => b.x - a.x);

  if (candidates.length === 0) return null;
  const orderVal = candidates[0];

  const productDetailsHeader = items.find(
    (item) =>
      /^Product\s*Details$/i.test(item.str) &&
      item.y > orderHeader.y &&
      item.y <= orderHeader.y + 30
  );

  const foldHereItem = items.find(
    (item) => /Fold\s*Here/i.test(item.str) && item.y < orderVal.y
  );

  if (foldHereItem) {
    const cutY = (orderVal.y + (foldHereItem.y + foldHereItem.height)) / 2;
    const leftEdge = productDetailsHeader
      ? Math.max(10, productDetailsHeader.x - 6)
      : 13;
    const boxWidth = pageWidth - leftEdge * 2;
    const rowHeight = 58;

    return {
      mode: "new_row",
      orderNo: orderVal.str,
      cutY,
      rowHeight,
      boxX: leftEdge,
      boxWidth,
      labelX: productDetailsHeader ? productDetailsHeader.x : leftEdge + 6,
    };
  }

  return {
    mode: "fallback",
    orderNo: orderVal.str,
    orderHeader,
    orderVal,
  };
}

async function generateBarcodePngBytes(orderNo) {
  const canvas = document.createElement("canvas");
  window.JsBarcode(canvas, orderNo, {
    format: "CODE128",
    displayValue: true,
    font: "sans-serif",
    fontOptions: "bold",
    fontSize: 26,
    textMargin: 3,
    width: 4,
    height: 82,
    margin: 4,
    background: "#ffffff",
    lineColor: "#000000",
  });

  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/png")
  );
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}

async function renderNewRowPage(outDoc, srcDoc, pageIndex, target, boldFont, regularFont) {
  const {
    rgb,
    pushGraphicsState,
    rectangle,
    clip,
    endPath,
    popGraphicsState,
  } = window.PDFLib;

  const [embeddedPage] = await outDoc.embedPdf(srcDoc, [pageIndex]);
  const srcPage = srcDoc.getPage(pageIndex);
  const { width, height } = srcPage.getSize();
  const outPage = outDoc.addPage([width, height]);

  const { cutY, rowHeight, boxX, boxWidth, labelX, orderNo } = target;

  outPage.pushOperators(
    pushGraphicsState(),
    rectangle(0, cutY, width, height - cutY),
    clip(),
    endPath()
  );
  outPage.drawPage(embeddedPage, { x: 0, y: 0 });
  outPage.pushOperators(popGraphicsState());

  outPage.pushOperators(
    pushGraphicsState(),
    rectangle(0, 0, width, cutY - rowHeight),
    clip(),
    endPath()
  );
  outPage.drawPage(embeddedPage, { x: 0, y: -rowHeight });
  outPage.pushOperators(popGraphicsState());

  outPage.drawRectangle({
    x: 0,
    y: cutY - rowHeight,
    width,
    height: rowHeight,
    color: rgb(1, 1, 1),
  });

  const boxY = cutY - rowHeight + 4;
  const boxHeight = rowHeight - 7;

  outPage.drawRectangle({
    x: boxX,
    y: boxY,
    width: boxWidth,
    height: boxHeight,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1.5,
    color: rgb(1, 1, 1),
  });

  outPage.drawText("Order No. Barcode", {
    x: labelX,
    y: boxY + boxHeight - 17,
    size: 10,
    font: boldFont,
    color: rgb(0, 0, 0),
  });

  outPage.drawText(orderNo, {
    x: labelX,
    y: boxY + boxHeight - 33,
    size: 9.5,
    font: regularFont,
    color: rgb(0.2, 0.2, 0.2),
  });

  const pngBytes = await generateBarcodePngBytes(orderNo);
  const pngImage = await outDoc.embedPng(pngBytes);
  const maxBarcodeWidth = Math.min(250, boxWidth - 150);
  const maxBarcodeHeight = boxHeight - 8;
  const dims = pngImage.scaleToFit(maxBarcodeWidth, maxBarcodeHeight);
  const drawX = boxX + boxWidth - dims.width - 10;
  const drawY = boxY + (boxHeight - dims.height) / 2;

  outPage.drawImage(pngImage, {
    x: drawX,
    y: drawY,
    width: dims.width,
    height: dims.height,
  });
}

async function renderFallbackPage(outDoc, srcDoc, pageIndex, target) {
  const { rgb } = window.PDFLib;
  const [embeddedPage] = await outDoc.embedPdf(srcDoc, [pageIndex]);
  const srcPage = srcDoc.getPage(pageIndex);
  const { width, height } = srcPage.getSize();
  const outPage = outDoc.addPage([width, height]);
  outPage.drawPage(embeddedPage, { x: 0, y: 0 });

  const pngBytes = await generateBarcodePngBytes(target.orderNo);
  const pngImage = await outDoc.embedPng(pngBytes);
  const dims = pngImage.scaleToFit(180, 32);
  const drawX = width - dims.width - 20;
  const drawY = Math.max(8, target.orderVal.y - 4);

  outPage.drawRectangle({
    x: drawX - 2,
    y: drawY - 2,
    width: dims.width + 4,
    height: dims.height + 4,
    color: rgb(1, 1, 1),
  });
  outPage.drawImage(pngImage, {
    x: drawX,
    y: drawY,
    width: dims.width,
    height: dims.height,
  });
}

function setProgress(current, total, label) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  progressFill.style.width = `${pct}%`;
  progressText.textContent = label;
}

function showError(message) {
  errorBanner.textContent = message;
  errorBanner.hidden = false;
}

function clearError() {
  errorBanner.textContent = "";
  errorBanner.hidden = true;
}

function cleanupPreviousRun() {
  if (state.downloadUrl) {
    URL.revokeObjectURL(state.downloadUrl);
    state.downloadUrl = null;
  }
  state.originalPdfDoc = null;
  state.modifiedPdfDoc = null;
  state.pageResults = [];
  state.currentPage = 1;
  state.totalPages = 0;
  downloadBtn.disabled = true;
  summaryPanel.hidden = true;
  previewSection.hidden = true;
}

async function renderPageToCanvas(pdfDoc, pageNum, canvas) {
  const page = await pdfDoc.getPage(pageNum);
  const baseViewport = page.getViewport({ scale: 1 });
  const targetWidth = 500;
  const scale = targetWidth / baseViewport.width;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale: scale * dpr });

  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
  canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

  const ctx = canvas.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;
}

async function renderComparison(pageNum) {
  if (!state.originalPdfDoc || !state.modifiedPdfDoc) return;
  const token = ++state.renderToken;
  state.currentPage = pageNum;

  pageIndicator.textContent = `Page ${pageNum} of ${state.totalPages}`;
  prevPageBtn.disabled = pageNum <= 1;
  nextPageBtn.disabled = pageNum >= state.totalPages;

  const info = state.pageResults[pageNum - 1];
  if (info && info.status === "processed") {
    pageOrderBadge.textContent = `Order No.: ${info.orderNo}`;
    pageOrderBadge.style.color = "";
  } else {
    pageOrderBadge.textContent = "Order No. not found on this page (skipped)";
    pageOrderBadge.style.color = "#b45309";
  }

  await Promise.all([
    renderPageToCanvas(state.originalPdfDoc, pageNum, originalCanvas),
    renderPageToCanvas(state.modifiedPdfDoc, pageNum, modifiedCanvas),
  ]);

  if (token !== state.renderToken) return;
}

async function handlePdfFile(file) {
  if (!file) return;
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    showError("Please upload a valid PDF file.");
    return;
  }

  clearError();
  cleanupPreviousRun();

  fileNameEl.textContent = file.name;
  fileNameEl.hidden = false;
  statusBar.hidden = false;
  setProgress(0, 1, "Loading PDF...");

  try {
    const rawBuffer = await file.arrayBuffer();
    const originalForPreview = rawBuffer.slice(0);
    const originalForText = rawBuffer.slice(0);

    const pdfJsDoc = await pdfjsLib.getDocument({ data: originalForText }).promise;
    const srcDoc = await window.PDFLib.PDFDocument.load(rawBuffer);
    const outDoc = await window.PDFLib.PDFDocument.create();
    const boldFont = await outDoc.embedFont(
      window.PDFLib.StandardFonts.HelveticaBold
    );
    const regularFont = await outDoc.embedFont(
      window.PDFLib.StandardFonts.Helvetica
    );

    const totalPages = pdfJsDoc.numPages;
    const srcPages = srcDoc.getPages();
    const results = [];
    let processedCount = 0;
    let skippedCount = 0;

    for (let i = 1; i <= totalPages; i++) {
      setProgress(i - 1, totalPages, `Processing page ${i} of ${totalPages}...`);
      const jsPage = await pdfJsDoc.getPage(i);
      const textContent = await jsPage.getTextContent();
      const srcPage = srcPages[i - 1];
      const { width } = srcPage.getSize();

      const target = extractOrderNoTarget(textContent.items, width);
      if (target && target.mode === "new_row") {
        await renderNewRowPage(outDoc, srcDoc, i - 1, target, boldFont, regularFont);
        processedCount += 1;
        results.push({ page: i, status: "processed", orderNo: target.orderNo });
      } else if (target) {
        await renderFallbackPage(outDoc, srcDoc, i - 1, target);
        processedCount += 1;
        results.push({ page: i, status: "processed", orderNo: target.orderNo });
      } else {
        const [copiedPage] = await outDoc.copyPages(srcDoc, [i - 1]);
        outDoc.addPage(copiedPage);
        skippedCount += 1;
        results.push({ page: i, status: "skipped", orderNo: null });
      }
    }

    setProgress(totalPages, totalPages, "Building output PDF...");
    const modifiedBytes = await outDoc.save();
    const modifiedForPreview = modifiedBytes.slice(0);

    const outBlob = new Blob([modifiedBytes], { type: "application/pdf" });
    state.downloadUrl = URL.createObjectURL(outBlob);
    state.outputFileName = file.name.replace(/\.pdf$/i, "") + "-barcoded.pdf";

    state.originalPdfDoc = await pdfjsLib.getDocument({
      data: originalForPreview,
    }).promise;
    state.modifiedPdfDoc = await pdfjsLib.getDocument({
      data: modifiedForPreview,
    }).promise;
    state.pageResults = results;
    state.totalPages = totalPages;

    const firstSize = srcPages[0].getSize();
    pageSizeInfoEl.textContent = `${Math.round(firstSize.width)} x ${Math.round(firstSize.height)} pt`;
    processedCountEl.textContent = String(processedCount);
    skippedCountEl.textContent = String(skippedCount);

    downloadBtn.disabled = false;
    summaryPanel.hidden = false;
    previewSection.hidden = false;
    setProgress(totalPages, totalPages, `Done (${processedCount} of ${totalPages} pages updated)`);

    await renderComparison(1);
  } catch (err) {
    showError(`Failed to process PDF: ${err.message || err}`);
    statusBar.hidden = true;
  }
}

fileInput.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  handlePdfFile(file);
});

dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});

dropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropzone.classList.add("is-dragover");
});

dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("is-dragover");
});

dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropzone.classList.remove("is-dragover");
  const file = event.dataTransfer?.files?.[0];
  handlePdfFile(file);
});

prevPageBtn.addEventListener("click", () => {
  if (state.currentPage > 1) {
    renderComparison(state.currentPage - 1);
  }
});

nextPageBtn.addEventListener("click", () => {
  if (state.currentPage < state.totalPages) {
    renderComparison(state.currentPage + 1);
  }
});

downloadBtn.addEventListener("click", () => {
  if (!state.downloadUrl) return;
  const link = document.createElement("a");
  link.href = state.downloadUrl;
  link.download = state.outputFileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
});
