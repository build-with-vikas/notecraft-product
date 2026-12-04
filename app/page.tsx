'use client'

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import JSZip from 'jszip'
import { MousePointer2, ArrowDown, ArrowLeft, Hash, RotateCw, Trash2, ArrowRight, ArrowUp, Check, ChevronDown, Download, Eye, FileImage, FileMinus2, FilePlus2, FileStack, Layers3, Menu, Play, RefreshCw, Scissors, Sparkles, Upload, X } from 'lucide-react'
import { type Asset, type NumberStyle, type Rotation, type StepId, UserError, friendlyError, kindOf, parsePageSelection, runWorkflow, stepOrder, steps, validatePipeline } from '@/lib/pdf-tools'
import { PagePicker, RangeEditor } from '@/components/page-picker'

type Tool = 'merge' | 'split' | 'extract' | 'delete' | 'rotate' | 'numbers' | 'jpg' | 'image-pdf' | 'pptx' | 'pipeline'

const tools: { id: Tool; label: string; eyebrow: string; description: string; icon: typeof Layers3; color: string }[] = [
  { id: 'pipeline', label: 'PDF Alchemy', eyebrow: 'Workflow', description: 'Split, merge and convert in one run.', icon: Sparkles, color: '#5b6fa8' },
  { id: 'merge', label: 'Merge PDFs', eyebrow: 'Organize', description: 'Combine files into one ordered document.', icon: Layers3, color: '#5b6fa8' },
  { id: 'split', label: 'Split PDF', eyebrow: 'Organize', description: 'Split by page ranges, or into single pages.', icon: Scissors, color: '#c97963' },
  { id: 'extract', label: 'Extract pages', eyebrow: 'Organize', description: 'Keep only the pages you pick, in one PDF.', icon: FileMinus2, color: '#7b7898' },
  { id: 'delete', label: 'Delete pages', eyebrow: 'Organize', description: 'Remove blank or unwanted pages.', icon: Trash2, color: '#c97963' },
  { id: 'rotate', label: 'Rotate PDF', eyebrow: 'Edit', description: 'Turn sideways pages the right way up.', icon: RotateCw, color: '#5b6fa8' },
  { id: 'numbers', label: 'Page numbers', eyebrow: 'Edit', description: 'Stamp a number on every page.', icon: Hash, color: '#8a9bba' },
  { id: 'jpg', label: 'PDF to JPG', eyebrow: 'Convert', description: 'Turn every page into a crisp image.', icon: FileImage, color: '#8a9bba' },
  { id: 'image-pdf', label: 'Images to PDF', eyebrow: 'Convert', description: 'Build a PDF from JPG, PNG or WebP files.', icon: FilePlus2, color: '#c97963' },
  { id: 'pptx', label: 'PPTX to images', eyebrow: 'Convert', description: 'Extract the images embedded in slides.', icon: FileStack, color: '#7b7898' },
]

const presets: { label: string; hint: string; steps: StepId[] }[] = [
  { label: 'Class notes → JPGs', hint: 'Split · Merge · Convert', steps: ['split', 'merge', 'jpg'] },
  { label: 'Pick pages → one PDF', hint: 'Extract', steps: ['extract'] },
  { label: 'Merge PDFs → JPGs', hint: 'Merge · Convert', steps: ['merge', 'jpg'] },
  { label: 'Slides → PDF', hint: 'PPTX images · Images to PDF', steps: ['pptx', 'image-pdf'] },
]

const widths = [{ value: 1200, label: 'Light', hint: '1200px' }, { value: 1600, label: 'Standard', hint: '1600px' }, { value: 2400, label: 'High', hint: '2400px' }]


function download(blob: Blob, name: string) { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000) }
const formatTime = (ms: number) => ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : ms < 60000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`
const mb = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

const ncxStyles = `
.ncx-progress { position: fixed; inset: 0 0 auto 0; height: 2px; z-index: 90; pointer-events: none; }
.ncx-progress i { display: block; height: 100%; width: 100%; transform-origin: 0 50%; transform: scaleX(var(--scroll-progress, 0)); background: #2390e6; transition: transform .12s linear; }
`

export default function Page() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [tool, setTool] = useState<Tool>('pipeline')
  const [files, setFiles] = useState<File[]>([])
  const [results, setResults] = useState<Asset[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [stepIndex, setStepIndex] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [liveMs, setLiveMs] = useState(0)
  const startedAt = useRef(0)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [mode, setMode] = useState<'light' | 'dark' | 'auto'>('light')
  const [modeOpen, setModeOpen] = useState(false)
  const [pipeline, setPipeline] = useState<StepId[]>(['split', 'merge', 'jpg'])
  const [alchemyRanges, setAlchemyRanges] = useState(['1-3'])
  const [toolRanges, setToolRanges] = useState([''])
  const [jpgWidth, setJpgWidth] = useState(1600)
  const [rotation, setRotation] = useState<Rotation>(90)
  const [numberStyle, setNumberStyle] = useState<NumberStyle>({ position: 'center', format: 'plain' })
  const [dragOver, setDragOver] = useState(false)
  const [pageDrag, setPageDrag] = useState(false)
  const addFilesRef = useRef<(list: FileList | null) => void>(() => {})
  const [pdfPages, setPdfPages] = useState(0)
  const [preview, setPreview] = useState<number | null>(null)
  const active = tools.find((item) => item.id === tool)!

  // Remember the moderator's preferred workflow and image size between visits.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('notecraft-prefs') || '{}')
      if (Array.isArray(saved.pipeline) && saved.pipeline.every((step: string) => step in steps)) setPipeline(saved.pipeline)
      if (widths.some((item) => item.value === saved.jpgWidth)) setJpgWidth(saved.jpgWidth)
      if (['light', 'dark', 'auto'].includes(saved.mode)) setMode(saved.mode)
    } catch { /* ignore */ }
  }, [])
  useEffect(() => { try { localStorage.setItem('notecraft-prefs', JSON.stringify({ pipeline, jpgWidth, mode })) } catch { /* ignore */ } }, [pipeline, jpgWidth, mode])

  const runSteps: StepId[] = tool === 'pipeline' ? pipeline : [tool]
  const inputKind = steps[runSteps[0]]?.input ?? 'pdf'
  const pipelineProblem = tool === 'pipeline' ? validatePipeline(pipeline) : ''
  const usesRanges = runSteps.some((step) => step === 'split' || step === 'extract' || step === 'delete') || tool === 'rotate'
  const ranges = tool === 'pipeline' ? alchemyRanges : toolRanges
  const setRanges = tool === 'pipeline' ? setAlchemyRanges : setToolRanges
  const singleFile = tool === 'split' || tool === 'extract' || tool === 'delete' || tool === 'rotate' || tool === 'numbers' || tool === 'jpg'
  const reorderable = files.length > 1 && (tool === 'merge' || tool === 'image-pdf' || tool === 'pipeline')
  const firstPdf = files.find((file) => kindOf(file) === 'pdf')
  const accepted = inputKind === 'image' ? 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp' : inputKind === 'pptx' ? '.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation' : '.pdf,application/pdf'
  const totalSize = useMemo(() => files.reduce((sum, file) => sum + file.size, 0), [files])
  const resultUrls = useMemo(() => results.map((result) => result.kind === 'image' ? URL.createObjectURL(result.blob) : ''), [results])
  useEffect(() => () => resultUrls.forEach((url) => url && URL.revokeObjectURL(url)), [resultUrls])
  const resultSize = useMemo(() => results.reduce((sum, result) => sum + result.blob.size, 0), [results])

  const shellRef = useRef<HTMLElement>(null)
  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const max = document.documentElement.scrollHeight - window.innerHeight
      shellRef.current?.style.setProperty('--scroll-progress', String(max > 0 ? Math.min(1, window.scrollY / max) : 0))
      const hero = document.getElementById('top')
      if (hero) { const range = Math.max(1, hero.offsetHeight - window.innerHeight); shellRef.current?.style.setProperty('--hero-progress', String(Math.max(0, Math.min(1, (window.scrollY - hero.offsetTop) / range)))) }
    }
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); if (frame) window.cancelAnimationFrame(frame) }
  }, [])

  useEffect(() => {
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files')
    const onEnter = (event: DragEvent) => { if (hasFiles(event)) setPageDrag(true) }
    const onOver = (event: DragEvent) => { if (hasFiles(event)) event.preventDefault() }
    const onDrop = (event: DragEvent) => { event.preventDefault(); setPageDrag(false) }
    window.addEventListener('dragenter', onEnter); window.addEventListener('dragover', onOver); window.addEventListener('drop', onDrop)
    return () => { window.removeEventListener('dragenter', onEnter); window.removeEventListener('dragover', onOver); window.removeEventListener('drop', onDrop) }
  }, [])

  useEffect(() => {
    if (preview === null) return
    const onKey = (event: KeyboardEvent) => {
      const images = results.map((result, index) => result.kind === 'image' ? index : -1).filter((index) => index >= 0)
      const position = images.indexOf(preview)
      if (event.key === 'Escape') setPreview(null)
      if (event.key === 'ArrowRight' && position < images.length - 1) setPreview(images[position + 1])
      if (event.key === 'ArrowLeft' && position > 0) setPreview(images[position - 1])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview, results])

  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => setLiveMs(performance.now() - startedAt.current), 41)
    return () => window.clearInterval(timer)
  }, [busy])

  useEffect(() => {
    const band = document.querySelector('.nc-demo-band')
    if (!band) return
    if (!('IntersectionObserver' in window)) { band.classList.add('in'); return }
    // Self-playing demo: pick pages -> ranges -> Split/Merge/Convert -> timer -> JPGs, on an 8 s loop while visible.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const q = (selector: string) => Array.from(band.querySelectorAll<HTMLElement>(selector))
    const pages = q('.hero-pages i.on'), chips = q('.hero-chips b'), flow = q('.hero-flow span'), jpgs = q('.hero-jpgs figure')
    const cursor = band.querySelector<HTMLElement>('.hero-cursor'), timer = band.querySelector<HTMLElement>('.hero-time')
    const cycle = 8000
    let frame = 0, start = 0
    const at = (list: HTMLElement[], first: number, step: number, t: number) => list.forEach((el, i) => el.classList.toggle('lit', t >= first + i * step && t < 7400))
    const tick = (now: number) => {
      if (!start) start = now
      const t = (now - start) % cycle
      at(pages, 500, 450, t); at(chips, 2600, 300, t); at(flow, 3200, 400, t); at(jpgs, 4400, 150, t)
      if (cursor) {
        const k = Math.max(0, Math.min(pages.length - 1, Math.floor((t - 350) / 450)))
        const target = pages[k]
        if (target) { cursor.style.left = `${target.offsetLeft + target.offsetWidth * 0.55}px`; cursor.style.top = `${target.offsetTop + target.offsetHeight * 0.5}px` }
        cursor.classList.toggle('show', t > 150 && t < 2900)
      }
      if (timer) { const p = Math.max(0, Math.min(1, (t - 3200) / 1200)); const ms = t < 7400 ? Math.round(797 * (1 - Math.pow(1 - p, 3))) : 0; timer.textContent = `⏱ ${ms} ms`; timer.classList.toggle('done', p >= 1 && t < 7400) }
      frame = requestAnimationFrame(tick)
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { band.classList.add('in'); if (!reduced && !frame) { band.classList.add('live'); start = 0; frame = requestAnimationFrame(tick) } }
      else if (frame) { cancelAnimationFrame(frame); frame = 0 }
    }, { threshold: 0.25 })
    observer.observe(band)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [])
  useEffect(() => {
    // Cursor spotlight on cards
    const onMove = (event: PointerEvent) => {
      const card = (event.target as Element | null)?.closest?.('.nc-tool, .nc-why-cards article') as HTMLElement | null
      if (!card) return
      const box = card.getBoundingClientRect()
      card.style.setProperty('--mx', `${event.clientX - box.left}px`); card.style.setProperty('--my', `${event.clientY - box.top}px`)
    }
    document.addEventListener('pointermove', onMove, { passive: true })
    // Scroll reveals
    const targets = Array.from(document.querySelectorAll<HTMLElement>('.nc-section-heading, .nc-why-copy, .nc-why-cards article, .nc-tool-rail .rail-group'))
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => document.removeEventListener('pointermove', onMove)
    targets.forEach((el, index) => { el.classList.add('rv'); el.style.setProperty('--rv-delay', `${(index % 4) * 90}ms`) })
    const reveal = new IntersectionObserver((entries) => entries.forEach((entry) => { if (entry.isIntersecting) { entry.target.classList.add('rv-in'); reveal.unobserve(entry.target) } }), { threshold: 0.15, rootMargin: '0px 0px -40px 0px' })
    targets.forEach((el) => reveal.observe(el))
    return () => { document.removeEventListener('pointermove', onMove); reveal.disconnect() }
  }, [])

  function setPointerVars(x: number, y: number) { shellRef.current?.style.setProperty('--pointer-x', String(x)); shellRef.current?.style.setProperty('--pointer-y', String(y)) }
  function handleHeroPointer(event: React.PointerEvent<HTMLElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    setPointerVars((event.clientX - bounds.left) / bounds.width * 2 - 1, (event.clientY - bounds.top) / bounds.height * 2 - 1)
  }

  function chooseTool(next: Tool) { setTool(next); setFiles([]); setResults([]); setError(''); setProgress(0); setToolRanges(['']) }

  function changePipeline(next: StepId[]) {
    const nextKind = steps[next[0]]?.input ?? 'pdf'
    if (nextKind !== inputKind) setFiles([])
    setPipeline(next); setResults([]); setError('')
  }
  function moveStep(index: number, delta: number) {
    const next = [...pipeline]; const target = index + delta
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    changePipeline(next)
  }
  function moveFile(index: number, delta: number) {
    const next = [...files]; const target = index + delta
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    setFiles(next); setResults([])
  }

  function addFiles(list: FileList | null) {
    if (!list || !list.length) return
    const incoming = Array.from(list)
    const valid = incoming.filter((file) => kindOf(file) === inputKind)
    if (!valid.length) { setError(`Choose ${inputKind === 'image' ? 'JPG, PNG or WebP images' : inputKind === 'pptx' ? 'a PPTX presentation' : 'PDF files'} for ${tool === 'pipeline' ? `this workflow (it starts with ${steps[runSteps[0]].label})` : 'this tool'}.`); return }
    if (valid.some((file) => file.size > 500 * 1024 * 1024)) { setError('Files must be smaller than 500 MB each.'); return }
    const skipped = incoming.length - valid.length
    setError(skipped ? `${skipped} file${skipped > 1 ? 's were' : ' was'} skipped because ${skipped > 1 ? 'they are' : 'it is'} not the right type.` : '')
    setResults([])
    setFiles((current) => { if (singleFile) return [valid[0]]; const key = (file: File) => `${file.name}|${file.size}|${file.lastModified}`; const seen = new Set(current.map(key)); return [...current, ...valid.filter((file) => { const fresh = !seen.has(key(file)); seen.add(key(file)); return fresh })] })
  }

  addFilesRef.current = addFiles

  async function run() {
    if (!files.length) { setError('Add a file to begin.'); return }
    if (pipelineProblem) { setError(pipelineProblem); return }
    setBusy(true); setError(''); setResults([]); setProgress(2); setStepIndex(0); setElapsed(0)
    const started = performance.now()
    startedAt.current = started; setLiveMs(0)
    try {
      const created = await runWorkflow(files, runSteps, {
        ranges,
        emptyRanges: tool === 'split' ? 'every-page' : 'error',
        jpgWidth,
        rotation,
        rotateRanges: tool === 'rotate' ? toolRanges : [],
        numbers: numberStyle,
        onProgress: (percent, index) => { setProgress(percent); setStepIndex(index) },
      })
      setResults(created)
      setElapsed(performance.now() - started)
      setProgress(100)
      setTimeout(() => document.getElementById('results')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60)
    } catch (cause) {
      if (!(cause instanceof UserError)) console.error('[notecraft] processing failed', cause)
      setError(friendlyError(cause))
      setProgress(0)
    } finally { setBusy(false) }
  }

  async function downloadAll() {
    if (!results.length) return
    if (results.length === 1) { download(results[0].blob, results[0].name); return }
    const zip = new JSZip(); const folder = `${results[0].origin}-${tool === 'pipeline' ? 'alchemy' : tool}`
    results.forEach((result) => zip.file(`${folder}/${result.name}`, result.blob))
    download(await zip.generateAsync({ type: 'blob' }), `${folder}.zip`)
  }

  const currentStep = steps[runSteps[Math.min(stepIndex, runSteps.length - 1)]]
  useEffect(() => { setPdfPages(0) }, [firstPdf])
  const selectedCount = useMemo(() => pdfPages ? new Set(ranges.flatMap((range) => parsePageSelection(range, pdfPages))).size : 0, [ranges, pdfPages])
  const imageResults = results.filter((result) => result.kind === 'image')
  const rangeTitle = tool === 'delete' ? 'Pages to delete' : tool === 'rotate' ? 'Pages to rotate (optional)' : runSteps.includes('split') ? (tool === 'split' ? 'Page ranges (optional)' : 'Split into ranges') : 'Pages to keep'
  const rangeHint = tool === 'delete' ? 'These pages are removed. Every other page is kept, in order.' : tool === 'rotate' ? 'Leave empty to rotate every page, or pick just the sideways ones.' : tool === 'split' ? 'Each range becomes its own PDF. Leave empty to split every page into a separate PDF.' : runSteps.includes('split') ? `Each range becomes one PDF${runSteps.includes('merge') ? ', and the merge step combines them in this order' : ''}.` : 'Every page in these ranges is kept, in page order, in a single PDF.'
  const blocks = [tool === 'pipeline' && 'workflow', 'files', usesRanges && 'pages', runSteps.includes('rotate') && 'rotate', runSteps.includes('numbers') && 'numbers', runSteps.includes('jpg') && 'jpg'].filter(Boolean) as string[]
  const blockNo = (name: string) => blocks.indexOf(name) + 1
  const pickerLabel = tool === 'delete' ? 'Pick the pages to delete' : tool === 'rotate' ? 'Pick the pages to rotate' : 'Pick the taught pages'

  return <main ref={shellRef} className={`nc-shell mode-${mode}`}>
    <style dangerouslySetInnerHTML={{ __html: ncxStyles }} />
    <div className="ncx-progress" aria-hidden="true"><i /></div>
    <header className="nc-nav"><a href="#top" className="nc-brand"><img src="/dbmci-shield.png" alt="" width={22} height={25} /> NOTECRAFT <small>by DBMCI One</small></a><nav className={mobileMenu ? 'nc-navlinks open' : 'nc-navlinks'}><a href="#studio" onClick={() => setMobileMenu(false)}>Studio</a><a href="#tools" onClick={() => setMobileMenu(false)}>Why NoteCraft</a></nav><div className="mode-picker"><button className="mode-toggle" aria-expanded={modeOpen} aria-controls="mode-options" onClick={() => setModeOpen((open) => !open)}>Mode <span>{mode}</span><ChevronDown size={13} /></button>{modeOpen && <div id="mode-options" className="mode-options" role="menu">{(['light', 'dark', 'auto'] as const).map((option) => <button key={option} role="menuitem" className={mode === option ? 'active' : ''} onClick={() => { setMode(option); setModeOpen(false) }}>{option}</button>)}</div>}</div><button className="nc-menu" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Open navigation"><Menu size={18} /></button><a className="nc-nav-cta" href="#studio" onClick={() => chooseTool('pipeline')}>Open PDF Alchemy <ArrowRight size={14} /></a></header>
    <section id="top" className="nc-hero" onPointerMove={handleHeroPointer} onPointerLeave={() => setPointerVars(0, 0)}><div className="nc-hero-stage"><div className="nc-orbit orbit-one" /><div className="nc-orbit orbit-two" /><div className="nc-hero-copy"><p className="nc-kicker"><span className="nc-pulse" /> Document operations, handled with intent</p><h1>Make every page<br /><em>land better.</em></h1><p className="nc-hero-sub">Merge, split, convert, and prepare documents in one controlled workspace.</p><div className="nc-hero-actions"><a href="#studio" className="nc-primary" onClick={() => chooseTool('pipeline')}><Play size={15} fill="currentColor" /> Start working</a><a href="#studio" className="nc-text-link">Explore the tools <ArrowDown size={14} /></a></div></div><div className="nc-hero-stack" aria-hidden="true"><div className="paper-fragment fragment-one">01 / 08<br /><b>BRIEF</b></div><div className="paper-fragment fragment-two">INDEX<br /><b>READY</b></div><div className="stack-back" /><div className="stack-mid" /><div className="stack-front"><span>DOCUMENT<br /><b>STUDIO</b></span><div className="stack-line" /><small>READY TO WORK</small></div><div className="hero-burst">{[1, 2, 3, 8, 9].map((page, index) => <i key={page} style={{ '--i': index } as React.CSSProperties}><b>{page}</b><span>0{index + 1}.jpg</span></i>)}<em>⏱ 797 ms</em></div></div><div className="nc-scroll-cue"><span>Scroll to work</span><ArrowDown size={14} /></div></div></section>
    <section className="nc-demo-band" aria-label="How PDF Alchemy works"><div className="nc-demo-inner">
      <div className="nc-demo-copy"><p className="nc-kicker">PDF Alchemy</p><h2>Class notes,<br /><em>ready in one run.</em></h2><p>Pick the pages the faculty taught. NoteCraft splits, merges and converts them into JPGs for the DBMCI One app.</p><div className="nc-hero-actions"><a href="#studio" className="nc-primary" onClick={() => chooseTool('pipeline')}><Sparkles size={15} /> Open PDF Alchemy</a><a href="#studio" className="nc-text-link" onClick={() => chooseTool('merge')}>All 10 tools <ArrowDown size={14} /></a></div></div>
      <div className="hero-demo" aria-hidden="true">
        <div className="hero-card"><div className="hero-card-head"><span>LENS (Chapter 2).pdf</span><small>12 pages</small></div><div className="hero-pages">{Array.from({ length: 12 }, (_, index) => <i key={index} className={[0, 1, 2, 7, 8].includes(index) ? 'on' : ''}>{index + 1}</i>)}<span className="hero-cursor"><MousePointer2 size={20} fill="#151b26" color="#fff" strokeWidth={1.5} /></span></div><div className="hero-chips"><b>R1 1–3</b><b>R2 8–9</b></div></div>
        <div className="hero-flow"><span>Split</span><span>Merge</span><span>Convert</span></div>
        <div className="hero-card"><div className="hero-card-head"><span>Ready to upload</span><small className="hero-time">⏱ 797 ms</small></div><div className="hero-jpgs">{[1, 2, 3, 8, 9].map((page, index) => <figure key={page}><i>{page}</i><figcaption>0{index + 1}.jpg</figcaption></figure>)}</div></div>
      </div>
    </div></section>
    <section className="nc-tape" aria-hidden="true">
      {[0, 1].map((row) => <div key={row} className={`tape tape-${row}`}><div className="tape-track">{[0, 1].map((copy) => <span key={copy}>{(row ? ['Convert', 'Number', 'Rotate', 'Extract', 'Split', 'Merge', 'Release'] : ['Merge', 'Split', 'Extract', 'Rotate', 'Number', 'Convert', 'Release']).map((word, index) => <Fragment key={word}>{index % 2 ? <em>{word}</em> : <b>{word}</b>}<i>✦</i></Fragment>)}</span>)}</div></div>)}
    </section>
    <section id="studio" className="nc-studio"><div className="nc-section-heading"><div><p className="nc-kicker">The workspace</p><h2>One place for<br /><em>the full job.</em></h2></div><p>Choose a tool, add your file and download the result.</p></div><div className="nc-studio-grid">
      <aside className="nc-tool-rail">{['Workflow', 'Organize', 'Edit', 'Convert'].map((group) => <div className="rail-group" key={group}><p className="rail-label">{group}</p>{tools.filter((item) => item.eyebrow === group).map((item) => { const Icon = item.icon; return <button key={item.id} onClick={() => chooseTool(item.id)} className={`nc-tool${tool === item.id ? ' active' : ''}${item.id === 'pipeline' ? ' featured' : ''}`} aria-current={tool === item.id ? 'true' : undefined}><span className="tool-icon"><Icon size={17} /></span><span><b>{item.label}</b><small>{item.description}</small></span><ArrowRight size={15} /></button> })}</div>)}</aside>
      <section className="nc-workbench">
        <header className="wb-head"><div><span className="workbench-number">{active.eyebrow} / {active.label}</span><h3>{active.label}</h3><p>{active.description}</p></div></header>

        {tool === 'pipeline' && <div className="wb-block">
          <div className="wb-block-head"><span className="wb-num">{blockNo('workflow')}</span><h4>Workflow</h4><small>{pipeline.length} step{pipeline.length === 1 ? '' : 's'} · runs top to bottom</small></div>
          <div className="pipeline-presets">{presets.map((preset) => { const on = preset.steps.join() === pipeline.join(); return <button type="button" key={preset.label} className={on ? 'active' : ''} aria-pressed={on} onClick={() => changePipeline(preset.steps)}><b>{preset.label}</b><small>{preset.hint}</small></button> })}</div>
          <div className="flow">{pipeline.map((step, index) => <Fragment key={`${step}-${index}`}>{index > 0 && <ArrowRight size={14} className="flow-arrow" aria-hidden="true" />}<div className="flow-step"><b>{String(index + 1).padStart(2, '0')}</b><span>{steps[step].label}<small>{steps[step].input === 'pptx' ? 'PPTX' : steps[step].input === 'image' ? 'Images' : 'PDF'} → {steps[step].output === 'image' ? 'Images' : 'PDF'}</small></span><span className="step-tools"><button type="button" disabled={index === 0} onClick={() => moveStep(index, -1)} aria-label={`Move ${steps[step].label} earlier`}><ArrowLeft size={12} /></button><button type="button" disabled={index === pipeline.length - 1} onClick={() => moveStep(index, 1)} aria-label={`Move ${steps[step].label} later`}><ArrowRight size={12} /></button><button type="button" onClick={() => changePipeline(pipeline.filter((_, stepIndex) => stepIndex !== index))} aria-label={`Remove ${steps[step].label}`}><X size={12} /></button></span></div></Fragment>)}{!pipeline.length && <p className="pipeline-empty">No steps yet. Pick a preset or add a step.</p>}</div>
          {pipelineProblem && pipeline.length > 0 && <p className="pipeline-warning" role="alert">{pipelineProblem}</p>}
          <div className="pipeline-add"><span>Add a step</span>{stepOrder.map((id) => <button type="button" key={id} onClick={() => changePipeline([...pipeline, id])}>+ {steps[id].label}</button>)}</div>
        </div>}

        <div className="wb-block">
          <div className="wb-block-head"><span className="wb-num">{blockNo('files')}</span><h4>{singleFile ? 'Your file' : 'Your files'}</h4><small>{files.length ? `${files.length} file${files.length > 1 ? 's' : ''} · ${mb(totalSize)}${reorderable ? ' · arrows set the order' : ''}` : inputKind === 'image' ? 'JPG, PNG or WebP' : inputKind === 'pptx' ? 'PowerPoint (.pptx)' : 'PDF'}</small></div>
          <div className={`nc-dropzone${dragOver ? ' over' : ''}${files.length ? ' compact' : ''}`} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); inputRef.current?.click() } }} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragOver(true) }} onDragLeave={() => setDragOver(false)} onDrop={(event) => { event.preventDefault(); setDragOver(false); addFiles(event.dataTransfer.files) }}><input ref={inputRef} type="file" hidden multiple={!singleFile} accept={accepted} onChange={(event) => { addFiles(event.target.files); event.target.value = '' }} /><div className="drop-icon"><Upload size={20} /></div><div><h4>{files.length ? (singleFile ? 'Drop another file to replace' : 'Drop more files to add') : 'Drop your file here'}</h4><p>or click to browse · {inputKind === 'image' ? 'JPG, PNG, WebP' : inputKind === 'pptx' ? 'PPTX' : 'PDF'}{singleFile ? ' · one file' : ' · multiple files'} · up to 500 MB</p></div></div>
          {files.length > 0 && <div className="file-list">{files.map((file, index) => <div className="file-row" key={`${file.name}-${file.size}-${index}`}>{reorderable && <span className="file-order">{index + 1}</span>}<span className="file-type">{file.name.split('.').pop()?.toUpperCase()}</span><span className="file-name">{file.name}</span><span className="file-size">{mb(file.size)}</span>{reorderable && <><button disabled={index === 0} onClick={() => moveFile(index, -1)} aria-label={`Move ${file.name} up`}><ArrowUp size={14} /></button><button disabled={index === files.length - 1} onClick={() => moveFile(index, 1)} aria-label={`Move ${file.name} down`}><ArrowDown size={14} /></button></>}<button onClick={() => { setFiles(files.filter((_, itemIndex) => itemIndex !== index)); setResults([]) }} aria-label={`Remove ${file.name}`}><X size={15} /></button></div>)}</div>}
        </div>

        {usesRanges && <div className="wb-block">
          <div className="wb-block-head"><span className="wb-num">{blockNo('pages')}</span><h4>{rangeTitle}</h4><small>{pdfPages ? `${selectedCount} of ${pdfPages} pages selected` : rangeHint.split('.')[0]}</small></div>
          <RangeEditor ranges={ranges} onChange={(next) => { setRanges(next); setResults([]) }} hint={rangeHint} />
          {firstPdf && <PagePicker file={firstPdf} ranges={ranges} onChange={(next) => { setRanges(next); setResults([]) }} onPageCount={setPdfPages} label={pickerLabel} />}
          {firstPdf && files.length > 1 && <p className="picker-note">The ranges apply to every PDF. The preview shows the first one.</p>}
        </div>}

        {runSteps.includes('rotate') && <div className="wb-block">
          <div className="wb-block-head"><span className="wb-num">{blockNo('rotate')}</span><h4>Rotation</h4><small>{tool === 'pipeline' ? 'Applies to every page at this step' : 'Lossless · the page content is not re-rendered'}</small></div>
          <div className="width-picker" role="radiogroup" aria-label="Rotation">{([[90, '90° right', 'Clockwise'], [180, '180°', 'Upside down'], [270, '90° left', 'Anticlockwise']] as const).map(([value, label, hint]) => <button type="button" role="radio" aria-checked={rotation === value} key={value} className={rotation === value ? 'active' : ''} onClick={() => { setRotation(value); setResults([]) }}>{label}<small>{hint}</small></button>)}</div>
        </div>}

        {runSteps.includes('numbers') && <div className="wb-block">
          <div className="wb-block-head"><span className="wb-num">{blockNo('numbers')}</span><h4>Numbering</h4><small>Placed upright, even on rotated pages</small></div>
          <div className="option-row">
            <div className="width-picker" role="radiogroup" aria-label="Number format">{([['plain', '1, 2, 3', 'Number only'], ['page-of', 'Page 1 of N', 'With total']] as const).map(([value, label, hint]) => <button type="button" role="radio" aria-checked={numberStyle.format === value} key={value} className={numberStyle.format === value ? 'active' : ''} onClick={() => { setNumberStyle({ ...numberStyle, format: value }); setResults([]) }}>{label}<small>{hint}</small></button>)}</div>
            <div className="width-picker" role="radiogroup" aria-label="Number position">{([['center', 'Bottom centre', 'Middle of the footer'], ['right', 'Bottom right', 'Corner']] as const).map(([value, label, hint]) => <button type="button" role="radio" aria-checked={numberStyle.position === value} key={value} className={numberStyle.position === value ? 'active' : ''} onClick={() => { setNumberStyle({ ...numberStyle, position: value }); setResults([]) }}>{label}<small>{hint}</small></button>)}</div>
          </div>
        </div>}

        {runSteps.includes('jpg') && <div className="wb-block">
          <div className="wb-block-head"><span className="wb-num">{blockNo('jpg')}</span><h4>Output</h4><small>JPG quality 92% · white background</small></div>
          <div className="width-picker" role="radiogroup" aria-label="JPG size">{widths.map((item) => <button type="button" role="radio" aria-checked={jpgWidth === item.value} key={item.value} className={jpgWidth === item.value ? 'active' : ''} onClick={() => { setJpgWidth(item.value); setResults([]) }}>{item.label}<small>{item.hint} wide</small></button>)}</div>
        </div>}

        {error && <p className="nc-error" role="alert">{error}</p>}

        {busy && <div className={`operation-scene operation-${runSteps[stepIndex] ?? tool}`} aria-live="polite"><div className="operation-scene-art" aria-hidden="true"><span className="scene-sheet sheet-a" /><span className="scene-sheet sheet-b" /><span className="scene-sheet sheet-c" /><span className="scene-spark" /></div><div className="operation-scene-copy"><span className="workbench-number">LIVE WORKFLOW · {progress}%</span><span className="live-timer" aria-label="Elapsed time">⏱ {formatTime(liveMs)}</span><strong>{currentStep?.live ?? active.label}</strong><small>{tool === 'pipeline' ? `Step ${stepIndex + 1} of ${runSteps.length} · ${currentStep?.label}` : 'Processing'}</small><div className="scene-progress"><i style={{ width: `${progress}%` }} /></div></div></div>}

        {results.length > 0 && <div className="result-panel" id="results">
          <div className="result-heading"><span><Check size={16} /> Ready to download</span><small>{results.length} file{results.length > 1 ? 's' : ''} · {mb(resultSize)}</small></div>
          {elapsed > 0 && <div className="run-timer"><span className="run-timer-icon" aria-hidden="true">⏱</span><div><b>{formatTime(elapsed)}</b><small>Converted from scratch, start to finish · {files.length} file{files.length > 1 ? 's' : ''} in → {results.length} file{results.length > 1 ? 's' : ''} out</small></div></div>}
          {imageResults.length > 0 && <div className="result-grid">{results.map((result, index) => result.kind === 'image' && <figure key={`${result.name}-${index}`} style={{ '--i': Math.min(index, 14) } as React.CSSProperties}><button type="button" className="result-thumb" onClick={() => setPreview(index)} aria-label={`Preview ${result.name}`}><img src={resultUrls[index]} alt={result.name} loading="lazy" /><span><Eye size={14} /></span></button><figcaption><b>{result.name}</b><small>{result.meta}</small></figcaption><button type="button" className="result-download" onClick={() => download(result.blob, result.name)} aria-label={`Download ${result.name}`}><Download size={14} /></button></figure>)}</div>}
          {results.map((result, index) => result.kind !== 'image' && <div className="result-row" key={`${result.name}-${index}`}><div><b>{result.name}</b><small>{result.meta} · {mb(result.blob.size)}</small></div><button onClick={() => download(result.blob, result.name)} aria-label={`Download ${result.name}`}><Download size={16} /></button></div>)}
        </div>}

        <div className={busy ? 'wb-actionbar busy' : 'wb-actionbar'}>
          {busy && <span className="wb-actionbar-progress" style={{ width: `${progress}%` }} aria-hidden="true" />}
          <div className="wb-summary">{busy ? <><b>{currentStep?.live ?? 'Working'}…</b><small>{progress}% · {formatTime(liveMs)}</small></> : results.length && elapsed ? <><b>Done in {formatTime(elapsed)}</b><small>{results.length} file{results.length > 1 ? 's' : ''} ready · {mb(resultSize)}</small></> : <><b>{files.length ? (files.length === 1 ? files[0].name : `${files.length} files`) : 'No file added yet'}</b><small>{[usesRanges && pdfPages ? `${selectedCount} of ${pdfPages} pages` : '', tool === 'pipeline' ? pipeline.map((step) => steps[step].label).join(' → ') : '', runSteps.includes('jpg') ? `JPG ${jpgWidth}px` : ''].filter(Boolean).join(' · ') || 'Add a file to begin'}</small></>}</div>
          {results.length > 0 && !busy && <button className="nc-secondary" onClick={downloadAll}><Download size={15} /> {results.length > 1 ? `Download all (${results.length})` : 'Download'}</button>}
          <button className="nc-run" disabled={busy || !files.length || !!pipelineProblem} onClick={run}>{busy ? <><RefreshCw size={15} className="spin" /> {progress}%</> : <><Sparkles size={15} /> {results.length ? 'Run again' : `Run ${active.label}`}</>}</button>
        </div>
      </section>
    </div></section>
    <section id="tools" className="nc-why"><div className="nc-why-inner"><div className="nc-why-copy"><p className="nc-kicker">Why NoteCraft</p><h2>Built for the work<br /><em>after every class.</em></h2><p>Moderators prepare class notes for the DBMCI One app every day. NoteCraft turns that repeated file shuffle into one run.</p><a className="nc-primary" href="#studio" onClick={() => chooseTool('pipeline')}>Open PDF Alchemy <ArrowRight size={14} /></a></div><div className="nc-why-cards"><article><span>01</span><strong>One run, not nine steps</strong><p>Split, merge and convert happen together. No downloading and re-uploading in between.</p></article><article><span>02</span><strong>Ten tools in one place</strong><p>Merge, split, rotate, number and convert without switching websites.</p></article><article><span>03</span><strong>Exact pages, exact order</strong><p>Pick the taught pages and get numbered JPGs in the order the app needs.</p></article></div></div></section>

    {pageDrag && <div className="nc-page-drop" onDragOver={(event) => event.preventDefault()} onDragLeave={(event) => { if (event.currentTarget === event.target) setPageDrag(false) }} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setPageDrag(false); addFilesRef.current(event.dataTransfer.files); document.querySelector('.nc-workbench')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}><div><Upload size={30} /><strong>Drop to add to {active.label}</strong><small>{inputKind === 'image' ? 'JPG, PNG or WebP' : inputKind === 'pptx' ? 'PPTX' : 'PDF'} · anywhere on the page</small></div></div>}

    {preview !== null && results[preview] && <div className="nc-lightbox" role="dialog" aria-label={results[preview].name} onClick={() => setPreview(null)}><figure onClick={(event) => event.stopPropagation()}><img src={resultUrls[preview]} alt={results[preview].name} /><figcaption><span><b>{results[preview].name}</b> · {results[preview].meta}</span><span><button type="button" onClick={() => download(results[preview].blob, results[preview].name)}><Download size={14} /> Download</button><button type="button" onClick={() => setPreview(null)} aria-label="Close preview"><X size={16} /></button></span></figcaption></figure></div>}

    <footer className="nc-site-footer">
      <div className="nc-site-footer-inner">
        <div className="nc-site-footer-brand">
          <a href="#top" aria-label="DBMCI One, back to top"><img src="/dbmci-one-logo.png" alt="DBMCI One" width={150} height={61} /></a>
          <p>NoteCraft prepares class notes for the DBMCI One app.</p>
        </div>
        <nav aria-label="Tools"><p>Tools</p><ul>{tools.map((item) => <li key={item.id}><a href="#studio" onClick={() => chooseTool(item.id)}>{item.label}</a></li>)}</ul></nav>
      </div>
      <div className="nc-site-footer-base"><span>© 2026 DBMCI One</span></div>
    </footer>
  </main>
}
