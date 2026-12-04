# NoteCraft — demo-day fixes

## Bugs fixed
- PDF Alchemy: "Images to PDF", "PPTX images" and "Extract pages" used to run Split; each step now does what its label says. The duplicate "Split PDF" button is gone.
- Alchemy now checks the order of steps (for example, you can't put Images to PDF straight after Split) and shows a clear warning.
- Split PDF on its own now accepts page ranges; leave them empty to split every page.
- Alchemy JPGs now use the same white-background, higher-resolution rendering as PDF to JPG.
- Page ranges that match no page give a clear error instead of an empty result.
- Images to PDF now works with WebP and with unusual JPG/PNG files.
- PPTX images come out in slide order (image2 before image10).
- Dropping the same file twice no longer duplicates the output.
- Errors are specific (password-protected, invalid PDF, bad range) instead of always saying "could not be rendered".
- Missing styles added: the progress bar, results panel and spinner. The Run button was white on white; it's now readable.
- Real DBMCI One logo in the nav, footer and favicon.

## New features
- Page picker: click page thumbnails to choose the taught pages, and the ranges fill in automatically.
- Workflow presets: Class notes → JPGs, Pick pages → one PDF, Merge PDFs → JPGs, Slides → PDF.
- Move steps up and down in Alchemy; reorder files before merging.
- New Extract pages tool: keep only the chosen pages, in one PDF.
- JPG size choice: Light 1200px, Standard 1600px, High 2400px.
- Output preview grid with a full-size lightbox (arrow keys and Esc); each JPG shows its source page number.
- ZIP downloads include a folder; the run time is shown ("done in 1.0s").
- Remembers your last workflow, JPG size and theme.
