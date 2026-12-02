# Meesho Label Order Barcode Tool Implementation Plan

**Goal:** Build a standalone client-side HTML/CSS/JS test tool in `meesho-label-change/` that accepts a multi-page Meesho shipping label PDF, replaces each page's `Order No.` text with a scannable Code 128 barcode plus the `Order No.` text underneath without changing PDF page dimensions, and lets the user preview and download the updated PDF.

**Architecture:** `pdfjs-dist` extracts text items and exact PDF coordinates for `Order No.` and its sub-order ID value on each page. `JsBarcode` renders a high-DPI Code 128 barcode with human-readable text to PNG bytes, and `pdf-lib` whites out the original `Order No.` value and stamps the barcode image directly onto the original PDF page, preserving exact page dimensions and vector quality on the rest of the label.

**Tech Stack:** Vanilla HTML5, CSS3, ES Modules JavaScript, `pdfjs-dist`, `pdf-lib`, `JsBarcode` (loaded via jsDelivr CDN).

## Global Constraints

- Exact original PDF page width and height must be preserved on every page.
- No comments of any kind in code or configuration files.
- Never use the em dash character anywhere.
- Support Code 128 encoding for alphanumeric/underscore sub-order IDs (e.g. `643999278536_1`).

## Review Focus

- Multi-page PDFs (60+ pages) must show live progress and complete without freezing the UI.
- Pages without a matching `Order No.` field in `Product Details` must be skipped gracefully and reported in the summary without failing the batch.
- Long or shifted `Order No.` values must not overlap the `Color` column on the left or the `Fold Here` line below.
- Courier-specific layouts (Delhivery, Xpress Bees, Shadowfax, Valmo, Ecom Express) must all be handled uniformly by anchoring to `Order No.` and `Color` text coordinates rather than hardcoded page offsets.
- Re-uploading a new PDF must clean up previous Blob URLs and reset preview/status state cleanly.

---

### Task 1: Create UI Structure and Styling (`index.html`, `styles.css`)

**Files:**
- Create: `meesho-label-change/index.html`
- Create: `meesho-label-change/styles.css`

**Interfaces:**
- Produces DOM IDs consumed by `app.js`: `#dropzone`, `#file-input`, `#status-bar`, `#progress-fill`, `#progress-text`, `#summary-panel`, `#processed-count`, `#skipped-count`, `#page-size-info`, `#download-btn`, `#preview-section`, `#prev-page-btn`, `#next-page-btn`, `#page-indicator`, `#original-canvas`, `#modified-canvas`, `#page-order-badge`.

- [ ] **Step 1:** Create `meesho-label-change/index.html` with semantic landmarks (`header`, `main`), accessible file dropzone + hidden/styled `<input type="file" accept="application/pdf">`, progress bar, summary stats, download button, and side-by-side Before/After `<canvas>` preview with page navigation.
- [ ] **Step 2:** Create `meesho-label-change/styles.css` with clean responsive layout, high-contrast typography, drag-over visual feedback, disabled button states, and responsive side-by-side preview grid.

---

### Task 2: Implement PDF Coordinate Detection, Barcode Generation, and Stamping (`app.js`)

**Files:**
- Create: `meesho-label-change/app.js`

**Interfaces:**
- Consumes DOM IDs from `index.html`.
- Functions:
  - `extractOrderNoTarget(textItems, pageWidth, pageHeight)`: finds `Order No.` header, `Color` header (for left boundary), and the order number string (e.g. `643999278536_1`) directly below `Order No.`, returning bounding box and text or `null`.
  - `generateBarcodePngBytes(orderNo)`: generates a crisp high-DPI Code 128 barcode + text PNG `Uint8Array` using `JsBarcode` on an offscreen canvas.
  - `stampOrderBarcodeOnPage(pdfDoc, page, target, pngBytes)`: whites out the original `Order No.` value region and embeds/draws the barcode PNG within the safe cell bounds (using open space between `Color` and `Order No.` without touching `Color` or `Fold Here`).
  - `processPdf(arrayBuffer, onProgress)`: processes all pages with `pdfjs-dist` + `pdf-lib`, returning `{ modifiedBytes, pageResults, pageSize }`.
  - `renderComparison(pageNum)`: renders the selected page from both the original and modified PDFs onto `#original-canvas` and `#modified-canvas`.

- [ ] **Step 1:** Implement `extractOrderNoTarget` using `pdfjs-dist` text item transforms (`transform[4]`, `transform[5]`, `width`, `height`) to locate `Order No.`, `Color`, and the sub-order ID below `Order No.`.
- [ ] **Step 2:** Implement `generateBarcodePngBytes` with `JsBarcode` (`format: 'CODE128'`, `displayValue: true`, crisp quiet zone, high scale factor for sharp printing).
- [ ] **Step 3:** Implement `stampOrderBarcodeOnPage` and `processPdf` with `pdf-lib`, ensuring original page mediaBox/cropBox dimensions are untouched.
- [ ] **Step 4:** Wire up file upload (click + drag-and-drop), progress updates, summary counts, before/after canvas preview navigation, and PDF download.

---

### Task 3: End-to-End Browser Verification

- [ ] **Step 1:** Start a local static server in `meesho-label-change/` and open `index.html` in the browser.
- [ ] **Step 2:** Verify layout, zero console/page errors, and test PDF processing (including multi-page coordinate detection, barcode rendering, and page dimension preservation).
