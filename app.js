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

  const colorHeader = items.find(
    (item) =>
      /^Color$/i.test(item.str) && Math.abs(item.y - orderHeader.y) <= 5
  );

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

  let colorRight = colorHeader ? colorHeader.x + colorHeader.width : 0;
  if (colorHeader) {
    const colorVal = items.find(
      (item) =>
        Math.abs(item.y - orderVal.y) <= 4 &&
        item.x >= colorHeader.x - 12 &&
        item.x + item.width < orderVal.x - 6
    );
    if (colorVal) {
      colorRight = Math.max(colorRight, colorVal.x + colorVal.width);
    }
  }

  const productDetailsHeader = items.find(
    (item) =>
      /^Product\s*Details$/i.test(item.str) &&
      item.y > orderHeader.y &&
      item.y <= orderHeader.y + 30
  );

  const boxRight = pageWidth - 20;
  const minLeft = colorRight > 0 ? colorRight + 24 : orderVal.x - 45;
  const availableWidth = Math.max(90, boxRight - minLeft);
  const boxWidth = Math.min(210, availableWidth);
  const boxX = boxRight - boxWidth;
  const boxY = Math.max(8, orderVal.y - 4);
  const boxTop = productDetailsHeader
    ? productDetailsHeader.y + productDetailsHeader.height - 1
    : orderHeader.y + 18;
  const boxHeight = Math.max(30, boxTop - boxY);

  return {
    orderNo: orderVal.str,
    orderHeader,
    orderVal,
    box: {
      x: boxX,
      y: boxY,
      width: boxWidth,
      height: boxHeight,
    },
  };
}

async function generateBarcodePngBytes(orderNo) {
  const canvas = document.createElement("canvas");
  window.JsBarcode(canvas, orderNo, {
    format: "CODE128",
    displayValue: true,
    font: "sans-serif",
    fontOptions: "bold",
    fontSize: 24,
    textMargin: 3,
    width: 4,
    height: 68,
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

async function stampOrderBarcodeOnPage(pdfDoc, page, target) {
  const { rgb } = window.PDFLib;
  const pngBytes = await generateBarcodePngBytes(target.orderNo);
  const pngImage = await pdfDoc.embedPng(pngBytes);

  const oh = target.orderHeader;
  const ov = target.orderVal;
  page.drawRectangle({
    x: Math.min(oh.x, ov.x) - 6,
    y: ov.y - 4,
    width: Math.max(oh.right, ov.x + ov.width) - Math.min(oh.x, ov.x) + 12,
    height: oh.y + 14 - (ov.y - 4),
    color: rgb(1, 1, 1),
  });

  page.drawRectangle({
    x: target.box.x,
    y: target.box.y,
    width: target.box.width,
    height: target.box.height,
    color: rgb(1, 1, 1),
  });

  const dims = pngImage.scaleToFit(target.box.width, target.box.height);
  const drawX = target.box.x + target.box.width - dims.width;
  const drawY = target.box.y + (target.box.height - dims.height) / 2;

  page.drawImage(pngImage, {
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
    const pdfLibDoc = await window.PDFLib.PDFDocument.load(rawBuffer);

    const totalPages = pdfJsDoc.numPages;
    const libPages = pdfLibDoc.getPages();
    const results = [];
    let processedCount = 0;
    let skippedCount = 0;

    for (let i = 1; i <= totalPages; i++) {
      setProgress(i - 1, totalPages, `Processing page ${i} of ${totalPages}...`);
      const jsPage = await pdfJsDoc.getPage(i);
      const textContent = await jsPage.getTextContent();
      const libPage = libPages[i - 1];
      const { width } = libPage.getSize();

      const target = extractOrderNoTarget(textContent.items, width);
      if (target) {
        await stampOrderBarcodeOnPage(pdfLibDoc, libPage, target);
        processedCount += 1;
        results.push({ page: i, status: "processed", orderNo: target.orderNo });
      } else {
        skippedCount += 1;
        results.push({ page: i, status: "skipped", orderNo: null });
      }
    }

    setProgress(totalPages, totalPages, "Building output PDF...");
    const modifiedBytes = await pdfLibDoc.save();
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

    const firstSize = libPages[0].getSize();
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
