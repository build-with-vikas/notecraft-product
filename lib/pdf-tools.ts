import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import JSZip from 'jszip'

export type AssetKind = 'pdf' | 'image' | 'pptx'

/** A file moving through NoteCraft. `sourcePages` remembers original (1-based) page numbers across split/merge. */
export type Asset = { name: string; blob: Blob; kind: AssetKind; meta: string; origin: string; sourcePages?: number[]; width?: number; height?: number }

export type StepId = 'split' | 'extract' | 'delete' | 'merge' | 'rotate' | 'numbers' | 'jpg' | 'image-pdf' | 'pptx'

export const steps: Record<StepId, { label: string; group: string; input: AssetKind; output: AssetKind; live: string }> = {
  split: { label: 'Split PDF', group: 'Organize', input: 'pdf', output: 'pdf', live: 'Splitting your selected page ranges' },
  extract: { label: 'Extract pages', group: 'Organize', input: 'pdf', output: 'pdf', live: 'Keeping only the selected pages' },
  merge: { label: 'Merge PDFs', group: 'Organize', input: 'pdf', output: 'pdf', live: 'Merging the PDFs in order' },
  jpg: { label: 'Convert to JPG', group: 'Convert', input: 'pdf', output: 'image', live: 'Converting pages into JPGs' },
  'image-pdf': { label: 'Images to PDF', group: 'Convert', input: 'image', output: 'pdf', live: 'Building a PDF from your images' },
  pptx: { label: 'PPTX images', group: 'Convert', input: 'pptx', output: 'image', live: 'Extracting images from the slides' },
  delete: { label: 'Delete pages', group: 'Organize', input: 'pdf', output: 'pdf', live: 'Removing the selected pages' },
  rotate: { label: 'Rotate pages', group: 'Edit', input: 'pdf', output: 'pdf', live: 'Rotating pages' },
  numbers: { label: 'Page numbers', group: 'Edit', input: 'pdf', output: 'pdf', live: 'Adding page numbers' },
}

export const stepOrder: StepId[] = ['split', 'extract', 'merge', 'rotate', 'numbers', 'jpg', 'image-pdf', 'pptx']

const kindNames: Record<AssetKind, string> = { pdf: 'PDFs', image: 'images', pptx: 'a PPTX file' }

export class UserError extends Error {}

export function kindOf(file: { name: string; type?: string }): AssetKind | null {
  const name = file.name.toLowerCase()
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf'
  if (name.endsWith('.pptx')) return 'pptx'
  if ((file.type ?? '').startsWith('image/') || /\.(jpe?g|png|webp)$/.test(name)) return 'image'
  return null
}

export function baseName(name: string) {
  return name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9-_ ]/gi, '').trim().replace(/\s+/g, '-') || 'document'
}

/** Returns a message describing why the sequence cannot run, or '' when it can. */
export function validatePipeline(pipeline: StepId[]) {
  if (!pipeline.length) return 'Add at least one step to the workflow.'
  for (let index = 1; index < pipeline.length; index++) {
    const previous = steps[pipeline[index - 1]]
    const current = steps[pipeline[index]]
    if (previous.output !== current.input) return `Step ${index + 1} (${current.label}) needs ${kindNames[current.input]}, but step ${index} (${previous.label}) produces ${kindNames[previous.output]}.`
  }
  return ''
}

const pad = (value: number) => String(value).padStart(2, '0')

/** "1-3, 8" → zero-based sorted page indices that exist in the document. */
export function parsePageSelection(value: string, max: number) {
  const pages = new Set<number>()
  for (const token of value.split(',').map((item) => item.trim()).filter(Boolean)) {
    const [startText, endText] = token.split(/\s*[-–—]\s*/).map((item) => Number.parseInt(item, 10))
    if (!Number.isFinite(startText)) continue
    const end = Number.isFinite(endText) ? endText : token.match(/[-–—]\s*$/) ? max : startText
    for (let page = Math.max(1, Math.min(startText, end)); page <= Math.min(max, Math.max(startText, end)); page++) pages.add(page - 1)
  }
  return [...pages].sort((a, b) => a - b)
}

/** Zero-based sorted indices → ["1-3", "8-9"] */
export function compressPages(indices: number[]) {
  const sorted = [...new Set(indices)].sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++
    out.push(start === sorted[i] ? `${start + 1}` : `${start + 1}-${sorted[i] + 1}`)
  }
  return out
}

function describe(pages: number[]) { return compressPages(pages.map((page) => page - 1)).join(', ').replace(/-/g, '–') }

function rangeGroups(ranges: string[], max: number) {
  const filled = ranges.map((range) => range.trim()).filter(Boolean)
  return filled.map((range) => {
    const pages = parsePageSelection(range, max)
    if (!pages.length) throw new UserError(`Range “${range}” doesn't match any page. This PDF has ${max} page${max === 1 ? '' : 's'}.`)
    return pages
  })
}

async function loadPdf(asset: Asset) {
  try {
    return await PDFDocument.load(await asset.blob.arrayBuffer())
  } catch (cause) {
    const message = cause instanceof Error ? cause.message.toLowerCase() : ''
    if (message.includes('encrypt') || message.includes('password')) throw new UserError(`“${asset.name}” is password-protected. Remove its password and try again.`)
    throw new UserError(`“${asset.name}” doesn't look like a valid PDF. Re-export it as PDF and try again.`)
  }
}

function sourcePagesOf(asset: Asset, count: number) { return asset.sourcePages ?? Array.from({ length: count }, (_, index) => index + 1) }

async function pickPages(source: PDFDocument, indices: number[]) {
  const part = await PDFDocument.create()
  const pages = await part.copyPages(source, indices)
  pages.forEach((page) => part.addPage(page))
  return new Blob([(await part.save()) as BlobPart], { type: 'application/pdf' })
}

let pdfjsPromise: Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> | null = null
export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString()
      return lib
    })
  }
  return pdfjsPromise
}

export async function openPdfForRendering(blob: Blob) {
  const { getDocument } = await loadPdfjs()
  const task = getDocument({ data: new Uint8Array(await blob.arrayBuffer()), verbosity: 0 })
  try {
    const pdf = await task.promise
    return Object.assign(pdf, { close: () => task.destroy() })
  } catch (cause) {
    task.destroy()
    const message = cause instanceof Error ? cause.message.toLowerCase() : ''
    if (message.includes('password')) throw new UserError('This PDF is password-protected. Remove its password and try again.')
    throw new UserError("This PDF couldn't be read. Re-export it as a standard PDF and try again.")
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new UserError('The browser ran out of memory while encoding an image. Try a smaller image width.')), type, quality))
}

export type Rotation = 90 | 180 | 270
export type NumberStyle = { position: 'center' | 'right'; format: 'plain' | 'page-of' }

type Options = { ranges: string[]; emptyRanges: 'every-page' | 'error'; jpgWidth: number; rotation?: Rotation; rotateRanges?: string[]; numbers?: NumberStyle; onProgress: (fraction: number) => void }

const normalise = (angle: number) => ((Math.round(angle / 90) * 90) % 360 + 360) % 360

/** Draws text so it reads upright along the *visual* bottom edge, whatever the page's /Rotate value. */
function drawUprightFooter(page: import('pdf-lib').PDFPage, text: string, font: import('pdf-lib').PDFFont, position: 'center' | 'right') {
  const box = page.getCropBox()
  const rotation = normalise(page.getRotation().angle)
  const sideways = rotation === 90 || rotation === 270
  const visualWidth = sideways ? box.height : box.width
  const visualHeight = sideways ? box.width : box.height
  const size = Math.max(8, Math.min(14, Math.min(visualWidth, visualHeight) * 0.018))
  const textWidth = font.widthOfTextAtSize(text, size)
  const margin = Math.max(14, visualHeight * 0.025)
  const vx = position === 'center' ? (visualWidth - textWidth) / 2 : visualWidth - textWidth - margin * 1.4
  const vy = margin
  // Map a point from the displayed (rotated) page back into the page's own coordinate space.
  const w = box.width, h = box.height
  const [x, y] = rotation === 90 ? [w - vy, vx] : rotation === 180 ? [w - vx, h - vy] : rotation === 270 ? [vy, h - vx] : [vx, vy]
  page.drawText(text, { x: box.x + x, y: box.y + y, size, font, color: rgb(0.22, 0.24, 0.3), rotate: degrees(rotation) })
}

async function runStep(step: StepId, input: Asset[], options: Options): Promise<Asset[]> {
  const wrong = input.find((asset) => asset.kind !== steps[step].input)
  if (wrong) throw new UserError(`${steps[step].label} needs ${kindNames[steps[step].input]}, but “${wrong.name}” is not one.`)
  const out: Asset[] = []

  if (step === 'split' || step === 'extract') {
    for (let fileIndex = 0; fileIndex < input.length; fileIndex++) {
      const asset = input[fileIndex]
      const source = await loadPdf(asset)
      const count = source.getPageCount()
      const original = sourcePagesOf(asset, count)
      let groups = rangeGroups(options.ranges, count)
      if (!groups.length) {
        if (step === 'split' && options.emptyRanges === 'every-page') groups = source.getPageIndices().map((index) => [index])
        else throw new UserError('Enter at least one page range, or pick pages from the preview.')
      }
      if (step === 'extract') groups = [[...new Set(groups.flat())].sort((a, b) => a - b)]
      const prefix = input.length > 1 ? `${asset.origin}-` : `${asset.origin}-`
      for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
        const pages = groups[groupIndex].map((index) => original[index])
        const single = groups.every((group) => group.length === 1) && step === 'split'
        const name = step === 'extract' ? `${prefix}selected-pages.pdf` : single ? `${prefix}page-${pad(pages[0])}.pdf` : `${prefix}part-${pad(groupIndex + 1)}.pdf`
        out.push({ name, blob: await pickPages(source, groups[groupIndex]), kind: 'pdf', origin: asset.origin, sourcePages: pages, meta: `${pages.length} page${pages.length === 1 ? '' : 's'} · ${pages.length === 1 ? 'page' : 'pages'} ${describe(pages)}` })
        options.onProgress((fileIndex + (groupIndex + 1) / groups.length) / input.length)
      }
    }
  } else if (step === 'delete') {
    for (let fileIndex = 0; fileIndex < input.length; fileIndex++) {
      const asset = input[fileIndex]
      const source = await loadPdf(asset)
      const count = source.getPageCount()
      const original = sourcePagesOf(asset, count)
      const remove = new Set(rangeGroups(options.ranges, count).flat())
      if (!remove.size) throw new UserError('Pick the pages to delete, or type their page numbers.')
      const keep = source.getPageIndices().filter((index) => !remove.has(index))
      if (!keep.length) throw new UserError("That would delete every page. Leave at least one page.")
      const pages = keep.map((index) => original[index])
      out.push({ name: `${asset.origin}-trimmed.pdf`, blob: await pickPages(source, keep), kind: 'pdf', origin: asset.origin, sourcePages: pages, meta: `${keep.length} page${keep.length === 1 ? '' : 's'} kept · ${remove.size} deleted (${describe([...remove].sort((a, b) => a - b).map((index) => original[index]))})` })
      options.onProgress((fileIndex + 1) / input.length)
    }
  } else if (step === 'rotate') {
    const turn = options.rotation ?? 90
    for (let fileIndex = 0; fileIndex < input.length; fileIndex++) {
      const asset = input[fileIndex]
      const doc = await loadPdf(asset)
      const count = doc.getPageCount()
      const chosen = new Set(rangeGroups(options.rotateRanges ?? [], count).flat())
      const targets = chosen.size ? [...chosen] : doc.getPageIndices()
      for (const index of targets) { const page = doc.getPage(index); page.setRotation(degrees(normalise(page.getRotation().angle + turn))) }
      const original = sourcePagesOf(asset, count)
      out.push({ name: `${asset.origin}-rotated.pdf`, blob: new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' }), kind: 'pdf', origin: asset.origin, sourcePages: asset.sourcePages, meta: `${targets.length === count ? `All ${count} pages` : `${targets.length} of ${count} pages (${describe(targets.sort((a, b) => a - b).map((index) => original[index]))})`} rotated ${turn === 270 ? '90° left' : turn === 180 ? '180°' : '90° right'}` })
      options.onProgress((fileIndex + 1) / input.length)
    }
  } else if (step === 'numbers') {
    const style = options.numbers ?? { position: 'center', format: 'plain' }
    for (let fileIndex = 0; fileIndex < input.length; fileIndex++) {
      const asset = input[fileIndex]
      const doc = await loadPdf(asset)
      const font = await doc.embedFont(StandardFonts.Helvetica)
      const count = doc.getPageCount()
      doc.getPages().forEach((page, index) => drawUprightFooter(page, style.format === 'page-of' ? `Page ${index + 1} of ${count}` : `${index + 1}`, font, style.position))
      out.push({ name: `${asset.origin}-numbered.pdf`, blob: new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' }), kind: 'pdf', origin: asset.origin, sourcePages: asset.sourcePages, meta: `${count} pages numbered · ${style.format === 'page-of' ? '“Page 1 of N”' : '1, 2, 3…'} · bottom ${style.position}` })
      options.onProgress((fileIndex + 1) / input.length)
    }
  } else if (step === 'merge') {
    const output = await PDFDocument.create()
    const pages: number[] = []
    for (let index = 0; index < input.length; index++) {
      const source = await loadPdf(input[index])
      const copied = await output.copyPages(source, source.getPageIndices())
      copied.forEach((page) => output.addPage(page))
      pages.push(...sourcePagesOf(input[index], source.getPageCount()))
      options.onProgress((index + 1) / input.length)
    }
    const sameOrigin = input.every((asset) => asset.origin === input[0].origin)
    out.push({ name: `${input[0].origin}-merged.pdf`, blob: new Blob([(await output.save()) as BlobPart], { type: 'application/pdf' }), kind: 'pdf', origin: input[0].origin, sourcePages: sameOrigin ? pages : undefined, meta: `${output.getPageCount()} pages · ${input.length} file${input.length === 1 ? '' : 's'} combined` })
  } else if (step === 'jpg') {
    let counter = 0
    for (let fileIndex = 0; fileIndex < input.length; fileIndex++) {
      const asset = input[fileIndex]
      const pdf = await openPdfForRendering(asset.blob)
      const original = sourcePagesOf(asset, pdf.numPages)
      try {
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
          const page = await pdf.getPage(pageNumber)
          const base = page.getViewport({ scale: 1 })
          const viewport = page.getViewport({ scale: Math.min(4, options.jpgWidth / base.width) })
          const canvas = document.createElement('canvas')
          canvas.width = Math.ceil(viewport.width)
          canvas.height = Math.ceil(viewport.height)
          const context = canvas.getContext('2d')
          if (!context) throw new UserError('Canvas rendering is unavailable in this browser.')
          context.fillStyle = '#ffffff'
          context.fillRect(0, 0, canvas.width, canvas.height)
          await page.render({ canvas, canvasContext: context, viewport } as Parameters<typeof page.render>[0]).promise
          const blob = await canvasToBlob(canvas, 'image/jpeg', 0.92)
          counter++
          const sourcePage = original[pageNumber - 1]
          out.push({ name: `${asset.origin}-${pad(counter)}.jpg`, blob, kind: 'image', origin: asset.origin, sourcePages: [sourcePage], width: canvas.width, height: canvas.height, meta: `${asset.sourcePages || input.length > 1 ? 'Source page' : 'Page'} ${sourcePage} · ${canvas.width} × ${canvas.height}` })
          page.cleanup()
          canvas.width = 1; canvas.height = 1
          options.onProgress((fileIndex + pageNumber / pdf.numPages) / input.length)
        }
      } finally {
        await pdf.close()
      }
    }
  } else if (step === 'image-pdf') {
    const output = await PDFDocument.create()
    for (let index = 0; index < input.length; index++) {
      const image = await embedImage(output, input[index])
      const page = output.addPage([image.width, image.height])
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height })
      options.onProgress((index + 1) / input.length)
    }
    out.push({ name: `${input[0].origin}-images.pdf`, blob: new Blob([(await output.save()) as BlobPart], { type: 'application/pdf' }), kind: 'pdf', origin: input[0].origin, meta: `${input.length} image${input.length === 1 ? '' : 's'} · ${output.getPageCount()} page PDF` })
  } else if (step === 'pptx') {
    for (let fileIndex = 0; fileIndex < input.length; fileIndex++) {
      const asset = input[fileIndex]
      let zip: JSZip
      try { zip = await JSZip.loadAsync(await asset.blob.arrayBuffer()) } catch { throw new UserError(`“${asset.name}” isn't a valid PPTX file.`) }
      const media = Object.keys(zip.files).filter((name) => /^ppt\/media\/.+\.(png|jpe?g|webp)$/i.test(name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      if (!media.length) throw new UserError(`“${asset.name}” has no embedded JPG, PNG or WebP images to extract.`)
      for (let index = 0; index < media.length; index++) {
        const ext = media[index].split('.').pop()!.toLowerCase()
        const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
        const blob = new Blob([await zip.files[media[index]].async('arraybuffer')], { type })
        out.push({ name: `${asset.origin}-image-${pad(index + 1)}.${ext === 'jpeg' ? 'jpg' : ext}`, blob, kind: 'image', origin: asset.origin, meta: `Embedded image ${index + 1} of ${media.length}` })
        options.onProgress((fileIndex + (index + 1) / media.length) / input.length)
      }
    }
  }
  return out
}

async function embedImage(output: PDFDocument, asset: Asset) {
  const type = asset.blob.type || (asset.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg')
  try {
    if (type === 'image/png') return await output.embedPng(await asset.blob.arrayBuffer())
    if (type === 'image/jpeg' || type === 'image/jpg') return await output.embedJpg(await asset.blob.arrayBuffer())
  } catch { /* fall through to re-encode */ }
  // WebP and unusual JPG/PNG variants: re-encode through a canvas.
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(asset.blob) } catch { throw new UserError(`“${asset.name}” couldn't be read as an image.`) }
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width; canvas.height = bitmap.height
  const context = canvas.getContext('2d')!
  context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  return output.embedJpg(await (await canvasToBlob(canvas, 'image/jpeg', 0.92)).arrayBuffer())
}

export function filesToAssets(files: File[]): Asset[] {
  return files.map((file) => ({ name: file.name, blob: file, kind: kindOf(file) ?? 'pdf', origin: baseName(file.name), meta: '' }))
}

export async function runWorkflow(files: File[], pipeline: StepId[], options: Omit<Options, 'onProgress'> & { onProgress: (percent: number, stepIndex: number) => void }) {
  const invalid = validatePipeline(pipeline)
  if (invalid) throw new UserError(invalid)
  let current = filesToAssets(files)
  for (let index = 0; index < pipeline.length; index++) {
    options.onProgress(Math.round((index / pipeline.length) * 100), index)
    current = await runStep(pipeline[index], current, { ...options, onProgress: (fraction) => options.onProgress(Math.min(99, Math.round(((index + fraction) / pipeline.length) * 100)), index) })
  }
  return current
}

export function friendlyError(cause: unknown) {
  if (cause instanceof UserError) return cause.message
  const message = cause instanceof Error ? cause.message : String(cause)
  if (/password|encrypt/i.test(message)) return 'This PDF is password-protected. Remove its password and try again.'
  if (/memory|allocation/i.test(message)) return 'The browser ran out of memory. Try a smaller image width or fewer pages at once.'
  return `Something went wrong while processing the file (${message}). Try again, or re-export the file and retry.`
}
