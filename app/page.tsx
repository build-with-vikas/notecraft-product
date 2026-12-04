'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import JSZip from 'jszip'
import { ArrowDown, ArrowRight, ArrowUp, Check, ChevronDown, Download, Eye, FileImage, FileMinus2, FilePlus2, FileStack, Layers3, Menu, Play, RefreshCw, Scissors, Sparkles, Upload, X } from 'lucide-react'
import { type Asset, type StepId, UserError, friendlyError, kindOf, runWorkflow, stepOrder, steps, validatePipeline } from '@/lib/pdf-tools'
import { PagePicker, RangeEditor } from '@/components/page-picker'

type Tool = 'merge' | 'split' | 'extract' | 'jpg' | 'image-pdf' | 'pptx' | 'pipeline'

const tools: { id: Tool; label: string; eyebrow: string; description: string; icon: typeof Layers3; color: string }[] = [
  { id: 'merge', label: 'Merge PDFs', eyebrow: '01', description: 'Combine files into one ordered document.', icon: Layers3, color: '#5b6fa8' },
  { id: 'split', label: 'Split PDF', eyebrow: '02', description: 'Split by page ranges, or into single pages.', icon: Scissors, color: '#c97963' },
  { id: 'extract', label: 'Extract pages', eyebrow: '03', description: 'Keep only the pages you pick, in one PDF.', icon: FileMinus2, color: '#7b7898' },
  { id: 'jpg', label: 'PDF to JPG', eyebrow: '04', description: 'Turn every page into a crisp image.', icon: FileImage, color: '#8a9bba' },
  { id: 'image-pdf', label: 'Images to PDF', eyebrow: '05', description: 'Build a PDF from JPG, PNG or WebP files.', icon: FilePlus2, color: '#c97963' },
  { id: 'pptx', label: 'PPTX to images', eyebrow: '06', description: 'Extract the images embedded in slides.', icon: FileStack, color: '#7b7898' },
  { id: 'pipeline', label: 'PDF Alchemy', eyebrow: '07', description: 'Chain operations into one automated run.', icon: Sparkles, color: '#5b6fa8' },
]

const presets: { label: string; hint: string; steps: StepId[] }[] = [
  { label: 'Class notes → JPGs', hint: 'Split · Merge · Convert', steps: ['split', 'merge', 'jpg'] },
  { label: 'Pick pages → one PDF', hint: 'Extract', steps: ['extract'] },
  { label: 'Merge PDFs → JPGs', hint: 'Merge · Convert', steps: ['merge', 'jpg'] },
  { label: 'Slides → PDF', hint: 'PPTX images · Images to PDF', steps: ['pptx', 'image-pdf'] },
]

const widths = [{ value: 1200, label: 'Light', hint: '1200px' }, { value: 1600, label: 'Standard', hint: '1600px' }, { value: 2400, label: 'High', hint: '2400px' }]

const tickerWords = ['MERGE', 'SPLIT', 'EXTRACT', 'CONVERT', 'ARRANGE', 'PREVIEW', 'RENDER', 'DELIVER']

function download(blob: Blob, name: string) { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000) }
const formatTime = (ms: number) => ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : ms < 60000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s`
const mb = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

const ncxStyles = `
@keyframes ncx-drift { 0%,100% { transform: translate3d(0,0,0) scale(1) } 33% { transform: translate3d(6vw,-3vh,0) scale(1.18) } 66% { transform: translate3d(-4vw,4vh,0) scale(.9) } }
@keyframes ncx-marquee { from { transform: translate3d(0,0,0) } to { transform: translate3d(-50%,0,0) } }
@keyframes ncx-draw { from { stroke-dashoffset: 1 } to { stroke-dashoffset: 0 } }
@keyframes ncx-halo { 0%,100% { opacity: .25; transform: scale(1) } 50% { opacity: .7; transform: scale(1.14) } }
@keyframes ncx-sweep { 0% { background-position: -140% 0 } 60%,100% { background-position: 240% 0 } }
@keyframes ncx-rise { from { opacity: 0; transform: translate3d(0,22px,0) } to { opacity: 1; transform: none } }
@keyframes ncx-float { 0%,100% { transform: translate3d(0,0,0); opacity: .18 } 50% { transform: translate3d(0,-26px,0); opacity: .6 } }
@keyframes ncx-beam { 0% { transform: translateX(-100%) } 100% { transform: translateX(300%) } }

.ncx-progress { position: fixed; inset: 0 0 auto 0; height: 3px; z-index: 90; pointer-events: none; }
.ncx-progress i { display: block; height: 100%; width: 100%; transform-origin: 0 50%; transform: scaleX(var(--scroll-progress, 0)); background: linear-gradient(90deg,#2F9CF4,#7b7898,#c97963,#2F9CF4); background-size: 300% 100%; animation: ncx-sweep 6s linear infinite; box-shadow: 0 0 18px rgba(47,156,244,.65); transition: transform .12s linear; }

.ncx-ticker { position: relative; overflow: hidden; border-top: 1px solid rgba(0,0,0,.07); border-bottom: 1px solid rgba(0,0,0,.07); padding: 20px 0; mask-image: linear-gradient(90deg,transparent,#000 12%,#000 88%,transparent); -webkit-mask-image: linear-gradient(90deg,transparent,#000 12%,#000 88%,transparent); }
.ncx-ticker-track { display: flex; width: max-content; animation: ncx-marquee 26s linear infinite; }
.ncx-ticker:hover .ncx-ticker-track { animation-play-state: paused; }
.ncx-ticker-track span { display: inline-flex; align-items: center; gap: 28px; padding-right: 28px; font-size: clamp(22px,3.4vw,44px); font-weight: 800; letter-spacing: -.02em; white-space: nowrap; opacity: .16; }
.ncx-ticker-track span i { width: 9px; height: 9px; border-radius: 50%; background: #2F9CF4; opacity: .9; font-style: normal; }
.ncx-ticker-track span b { transition: opacity .3s ease, color .3s ease; }
.ncx-ticker-track span b:hover { color: #2F9CF4; }

.ncx-footer { position: relative; overflow: hidden; isolation: isolate; padding: 72px 6vw 34px; border-top: 1px solid rgba(0,0,0,.07); }
.ncx-aurora { position: absolute; border-radius: 50%; filter: blur(80px); z-index: -1; pointer-events: none; }
.ncx-aurora.a { width: 46vw; height: 46vw; left: -12vw; top: -18vw; background: radial-gradient(circle,rgba(47,156,244,.34),transparent 68%); animation: ncx-drift 22s ease-in-out infinite; }
.ncx-aurora.b { width: 38vw; height: 38vw; right: -10vw; bottom: -16vw; background: radial-gradient(circle,rgba(201,121,99,.3),transparent 68%); animation: ncx-drift 28s ease-in-out infinite reverse; }
.ncx-aurora.c { width: 30vw; height: 30vw; left: 42%; top: 10%; background: radial-gradient(circle,rgba(123,120,152,.26),transparent 70%); animation: ncx-drift 34s ease-in-out infinite; }
.ncx-dust { position: absolute; width: 4px; height: 4px; border-radius: 50%; background: #2F9CF4; z-index: -1; animation: ncx-float 7s ease-in-out infinite; }

.ncx-grid { position: relative; display: grid; grid-template-columns: minmax(260px,1.5fr) repeat(2,minmax(150px,1fr)); gap: 52px; max-width: 1280px; margin: 0 auto; }
.ncx-grid > * { animation: ncx-rise .8s cubic-bezier(.2,.8,.2,1) both; }
.ncx-grid > *:nth-child(2) { animation-delay: .12s }
.ncx-grid > *:nth-child(3) { animation-delay: .24s }
@media (max-width: 860px) { .ncx-grid { grid-template-columns: 1fr; gap: 40px } }

.ncx-lockup { display: inline-flex; align-items: center; transition: transform .4s cubic-bezier(.2,.9,.2,1); }
.ncx-lockup:hover { transform: translateY(-2px) scale(1.03); }
.ncx-lockup img { display: block; width: clamp(150px, 16vw, 200px); height: auto; filter: drop-shadow(0 8px 22px rgba(35,144,230,.22)); }


.ncx-tag { margin: 18px 0 0; max-width: 340px; font-size: 14px; line-height: 1.65; opacity: .62; }

.ncx-cta { position: relative; overflow: hidden; margin-top: 24px; display: inline-flex; align-items: center; gap: 9px; padding: 12px 22px; border: none; border-radius: 999px; cursor: pointer; background: #2F9CF4; color: #fff; font-size: 14px; font-weight: 650; box-shadow: 0 10px 26px -10px rgba(47,156,244,.9); transition: transform .3s cubic-bezier(.2,.9,.2,1), box-shadow .3s ease; }
.ncx-cta:hover { transform: translateY(-3px) scale(1.03); box-shadow: 0 18px 34px -12px rgba(47,156,244,1); }
.ncx-cta:active { transform: translateY(0) scale(.98); }
.ncx-cta::after { content: ''; position: absolute; top: 0; left: 0; width: 40%; height: 100%; background: linear-gradient(90deg,transparent,rgba(255,255,255,.45),transparent); animation: ncx-beam 2.8s ease-in-out infinite; }
.ncx-cta svg { transition: transform .3s ease; }
.ncx-cta:hover svg { transform: translateX(4px); }

.ncx-colhead { margin: 0 0 18px; font-size: 11px; font-weight: 650; letter-spacing: .16em; text-transform: uppercase; opacity: .45; }
.ncx-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.ncx-link { position: relative; display: inline-flex; align-items: center; gap: 7px; padding: 4px 0; font-size: 14px; color: inherit; text-decoration: none; opacity: .72; background: none; border: none; cursor: pointer; font-family: inherit; text-align: left; transition: opacity .25s ease, transform .35s cubic-bezier(.2,.9,.2,1), color .25s ease; }
.ncx-link::before { content: ''; position: absolute; left: 0; bottom: 2px; height: 1px; width: 100%; transform: scaleX(0); transform-origin: 0 50%; background: #2F9CF4; transition: transform .38s cubic-bezier(.2,.9,.2,1); }
.ncx-link:hover { opacity: 1; color: #2F9CF4; transform: translateX(7px); }
.ncx-link:hover::before { transform: scaleX(1); }
.ncx-link i { font-style: normal; opacity: 0; transform: translateX(-6px); transition: opacity .3s ease, transform .3s ease; }
.ncx-link:hover i { opacity: 1; transform: translateX(0); }

.ncx-base { position: relative; max-width: 1280px; margin: 52px auto 0; padding-top: 24px; display: flex; flex-wrap: wrap; gap: 14px; justify-content: space-between; align-items: center; font-size: 13px; opacity: .55; }
.ncx-base::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 1px; background: linear-gradient(90deg,transparent,rgba(47,156,244,.55),rgba(201,121,99,.4),transparent); background-size: 220% 100%; animation: ncx-sweep 7s linear infinite; }
.ncx-base p { margin: 0; }
.ncx-live { display: inline-flex; align-items: center; gap: 8px; }
.ncx-live i { width: 7px; height: 7px; border-radius: 50%; background: #34d17a; animation: ncx-halo 1.9s ease-in-out infinite; }

@media (prefers-reduced-motion: reduce) {
  .ncx-progress i, .ncx-ticker-track, .ncx-aurora, .ncx-dust, .ncx-cta::after, .ncx-grid > *, .ncx-base::before, .ncx-live i { animation: none !important; }
}
`

export default function Page() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [tool, setTool] = useState<Tool>('merge')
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
  const [mode, setMode] = useState<'light' | 'dark' | 'auto' | 'neon' | 'ember' | 'mono'>('light')
  const [modeOpen, setModeOpen] = useState(false)
  const [pipeline, setPipeline] = useState<StepId[]>(['split', 'merge', 'jpg'])
  const [alchemyRanges, setAlchemyRanges] = useState(['1-3'])
  const [toolRanges, setToolRanges] = useState([''])
  const [jpgWidth, setJpgWidth] = useState(1600)
  const [dragOver, setDragOver] = useState(false)
  const [preview, setPreview] = useState<number | null>(null)
  const active = tools.find((item) => item.id === tool)!

  // Remember the moderator's preferred workflow and image size between visits.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('notecraft-prefs') || '{}')
      if (Array.isArray(saved.pipeline) && saved.pipeline.every((step: string) => step in steps)) setPipeline(saved.pipeline)
      if (widths.some((item) => item.value === saved.jpgWidth)) setJpgWidth(saved.jpgWidth)
      if (['light', 'dark', 'auto', 'neon', 'ember', 'mono'].includes(saved.mode)) setMode(saved.mode)
    } catch { /* ignore */ }
  }, [])
  useEffect(() => { try { localStorage.setItem('notecraft-prefs', JSON.stringify({ pipeline, jpgWidth, mode })) } catch { /* ignore */ } }, [pipeline, jpgWidth, mode])

  const runSteps: StepId[] = tool === 'pipeline' ? pipeline : [tool]
  const inputKind = steps[runSteps[0]]?.input ?? 'pdf'
  const pipelineProblem = tool === 'pipeline' ? validatePipeline(pipeline) : ''
  const usesRanges = runSteps.includes('split') || runSteps.includes('extract')
  const ranges = tool === 'pipeline' ? alchemyRanges : toolRanges
  const setRanges = tool === 'pipeline' ? setAlchemyRanges : setToolRanges
  const singleFile = tool === 'split' || tool === 'extract' || tool === 'jpg'
  const reorderable = files.length > 1 && (tool === 'merge' || tool === 'image-pdf' || tool === 'pipeline')
  const firstPdf = files.find((file) => kindOf(file) === 'pdf')
  const accepted = inputKind === 'image' ? 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp' : inputKind === 'pptx' ? '.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation' : '.pdf,application/pdf'
  const totalSize = useMemo(() => files.reduce((sum, file) => sum + file.size, 0), [files])
  const resultUrls = useMemo(() => results.map((result) => result.kind === 'image' ? URL.createObjectURL(result.blob) : ''), [results])
  useEffect(() => () => resultUrls.forEach((url) => url && URL.revokeObjectURL(url)), [resultUrls])
  const resultSize = useMemo(() => results.reduce((sum, result) => sum + result.blob.size, 0), [results])

  const [scrollProgress, setScrollProgress] = useState(0)
  const [heroProgress, setHeroProgress] = useState(0)
  const [pointer, setPointer] = useState({ x: 0, y: 0 })

  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      const max = document.documentElement.scrollHeight - window.innerHeight
      setScrollProgress(max > 0 ? Math.min(1, window.scrollY / max) : 0)
      const hero = document.getElementById('top')
      if (hero) { const range = Math.max(1, hero.offsetHeight - window.innerHeight); setHeroProgress(Math.max(0, Math.min(1, (window.scrollY - hero.offsetTop) / range))) }
    }
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); if (frame) window.cancelAnimationFrame(frame) }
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

  function handleHeroPointer(event: React.PointerEvent<HTMLElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    setPointer({ x: (event.clientX - bounds.left) / bounds.width * 2 - 1, y: (event.clientY - bounds.top) / bounds.height * 2 - 1 })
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
  const imageResults = results.filter((result) => result.kind === 'image')
  const rangeTitle = runSteps.includes('split') ? (tool === 'split' ? 'Page ranges (optional)' : 'Split into ranges') : 'Pages to keep'
  const rangeHint = tool === 'split' ? 'Each range becomes its own PDF. Leave empty to split every page into a separate PDF.' : runSteps.includes('split') ? `Each range becomes one PDF${runSteps.includes('merge') ? ', and the merge step combines them in this order' : ''}.` : 'Every page in these ranges is kept, in page order, in a single PDF.'

  return <main className={`nc-shell mode-${mode}`} style={{ '--scroll-progress': scrollProgress, '--hero-progress': heroProgress, '--pointer-x': pointer.x, '--pointer-y': pointer.y } as React.CSSProperties}>
    <style dangerouslySetInnerHTML={{ __html: ncxStyles }} />
    <div className="ncx-progress" aria-hidden="true"><i /></div>
    <header className="nc-nav"><a href="#top" className="nc-brand"><img src="/dbmci-shield.png" alt="" width={22} height={25} /> NOTECRAFT <small>by DBMCI One</small></a><nav className={mobileMenu ? 'nc-navlinks open' : 'nc-navlinks'}><a href="#studio" onClick={() => setMobileMenu(false)}>Studio</a><a href="#tools" onClick={() => setMobileMenu(false)}>Tools</a><a href="#method" onClick={() => setMobileMenu(false)}>Method</a></nav><div className="mode-picker"><button className="mode-toggle" aria-expanded={modeOpen} aria-controls="mode-options" onClick={() => setModeOpen((open) => !open)}>Mode <span>{mode}</span><ChevronDown size={13} /></button>{modeOpen && <div id="mode-options" className="mode-options" role="menu">{(['light', 'dark', 'auto', 'neon', 'ember', 'mono'] as const).map((option) => <button key={option} role="menuitem" className={mode === option ? 'active' : ''} onClick={() => { setMode(option); setModeOpen(false) }}>{option}</button>)}</div>}</div><button className="nc-menu" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Open navigation"><Menu size={18} /></button><a className="nc-nav-cta" href="#studio" onClick={() => chooseTool('pipeline')}>Open PDF Alchemy <ArrowRight size={14} /></a></header>
    <section id="top" className="nc-hero" onPointerMove={handleHeroPointer} onPointerLeave={() => setPointer({ x: 0, y: 0 })}><div className="nc-hero-stage"><div className="nc-orbit orbit-one" /><div className="nc-orbit orbit-two" /><div className="nc-hero-copy"><p className="nc-kicker"><span className="nc-pulse" /> Document operations, handled with intent</p><h1>Make every page<br /><em>land better.</em></h1><p className="nc-hero-sub">Merge, split, convert, and prepare documents in one controlled workspace.</p><div className="nc-hero-actions"><a href="#studio" className="nc-primary"><Play size={15} fill="currentColor" /> Start working</a><a href="#tools" className="nc-text-link">Explore the tools <ArrowDown size={14} /></a></div></div><div className="nc-hero-stack" aria-hidden="true"><div className="paper-fragment fragment-one">01 / 08<br /><b>BRIEF</b></div><div className="paper-fragment fragment-two">INDEX<br /><b>READY</b></div><div className="stack-back" /><div className="stack-mid" /><div className="stack-front"><span>DOCUMENT<br /><b>STUDIO</b></span><div className="stack-line" /><small>READY TO WORK</small></div></div><div className="nc-scroll-cue"><span>Scroll to work</span><ArrowDown size={14} /></div></div></section>
    <section id="studio" className="nc-studio"><div className="nc-section-heading"><div><p className="nc-kicker">The workspace</p><h2>One place for<br /><em>the full job.</em></h2></div><p>Choose an operation, add your files, and work through the document in your browser. Nothing leaves your computer.</p></div><div className="nc-studio-grid">
      <aside className="nc-tool-rail"><p className="rail-label">Choose an operation</p>{tools.map((item) => { const Icon = item.icon; return <button key={item.id} onClick={() => chooseTool(item.id)} className={tool === item.id ? 'nc-tool active' : 'nc-tool'}><span className="tool-index" style={{ color: item.color }}>{item.eyebrow}</span><Icon size={19} /><span><b>{item.label}</b><small>{item.description}</small></span><ArrowRight size={15} /></button> })}</aside>
      <section className="nc-workbench">
        <div className="workbench-top"><div><span className="workbench-number">{active.eyebrow} / {active.label}</span><h3>{active.label}</h3></div><span className="local-badge"><Check size={12} /> Processed locally</span></div>

        {tool === 'pipeline' && <div className="pipeline-builder">
          <div><span className="workbench-number">WORKFLOW BUILDER</span><h4>Build your sequence</h4><p>Start from a preset or add steps in any order. The workflow runs from top to bottom.</p></div>
          <div className="pipeline-presets">{presets.map((preset) => { const on = preset.steps.join() === pipeline.join(); return <button type="button" key={preset.label} className={on ? 'active' : ''} onClick={() => changePipeline(preset.steps)}><b>{preset.label}</b><small>{preset.hint}</small></button> })}</div>
          <div className="pipeline-steps">{pipeline.map((step, index) => <div className="pipeline-step" key={`${step}-${index}`}><b>{String(index + 1).padStart(2, '0')}</b><span>{steps[step].label}<small>{steps[step].input === 'pptx' ? 'PPTX' : steps[step].input === 'image' ? 'Images' : 'PDF'} → {steps[step].output === 'image' ? 'Images' : 'PDF'}</small></span><span className="step-tools"><button type="button" disabled={index === 0} onClick={() => moveStep(index, -1)} aria-label={`Move ${steps[step].label} up`}><ArrowUp size={13} /></button><button type="button" disabled={index === pipeline.length - 1} onClick={() => moveStep(index, 1)} aria-label={`Move ${steps[step].label} down`}><ArrowDown size={13} /></button><button type="button" onClick={() => changePipeline(pipeline.filter((_, stepIndex) => stepIndex !== index))} aria-label={`Remove ${steps[step].label}`}><X size={13} /></button></span></div>)}{!pipeline.length && <p className="pipeline-empty">No steps yet. Pick a preset or add a step below.</p>}</div>
          {pipelineProblem && pipeline.length > 0 && <p className="pipeline-warning" role="alert">{pipelineProblem}</p>}
          <div className="pipeline-add"><span>ADD A STEP</span>{stepOrder.map((id) => <button type="button" key={id} onClick={() => changePipeline([...pipeline, id])}><small>{steps[id].group}</small>{steps[id].label}</button>)}</div>
        </div>}

        {busy && <div className={`operation-scene operation-${runSteps[stepIndex] ?? tool}`} aria-live="polite"><div className="operation-scene-art" aria-hidden="true"><span className="scene-sheet sheet-a" /><span className="scene-sheet sheet-b" /><span className="scene-sheet sheet-c" /><span className="scene-spark" /></div><div className="operation-scene-copy"><span className="workbench-number">LIVE WORKFLOW · {progress}%</span><span className="live-timer" aria-label="Elapsed time">⏱ {formatTime(liveMs)}</span><strong>{currentStep?.live ?? active.label}</strong><small>{tool === 'pipeline' ? `Step ${stepIndex + 1} of ${runSteps.length} · ${currentStep?.label}` : 'Processing · keep this tab open'}</small><div className="scene-progress"><i style={{ width: `${progress}%` }} /></div></div></div>}

        <div className={dragOver ? 'nc-dropzone over' : 'nc-dropzone'} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); inputRef.current?.click() } }} onClick={() => inputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); setDragOver(true) }} onDragLeave={() => setDragOver(false)} onDrop={(event) => { event.preventDefault(); setDragOver(false); addFiles(event.dataTransfer.files) }}><input ref={inputRef} type="file" hidden multiple={!singleFile} accept={accepted} onChange={(event) => { addFiles(event.target.files); event.target.value = '' }} /><div className="drop-icon"><Upload size={22} /></div><h4>{files.length ? `${files.length} file${files.length > 1 ? 's' : ''} ready${singleFile ? ' · drop another to replace' : ' · drop more to add'}` : 'Drop files here'}</h4><p>or click to browse · {inputKind === 'image' ? 'JPG, PNG, WebP' : inputKind === 'pptx' ? 'PPTX' : 'PDF'}{singleFile ? ' · one file' : ' · multiple files'}</p></div>

        {files.length > 0 && <div className="file-list">{files.map((file, index) => <div className="file-row" key={`${file.name}-${file.size}-${index}`}>{reorderable && <span className="file-order">{index + 1}</span>}<span className="file-type">{file.name.split('.').pop()?.toUpperCase()}</span><span className="file-name">{file.name}</span><span className="file-size">{mb(file.size)}</span>{reorderable && <><button disabled={index === 0} onClick={() => moveFile(index, -1)} aria-label={`Move ${file.name} up`}><ArrowUp size={14} /></button><button disabled={index === files.length - 1} onClick={() => moveFile(index, 1)} aria-label={`Move ${file.name} down`}><ArrowDown size={14} /></button></>}<button onClick={() => { setFiles(files.filter((_, itemIndex) => itemIndex !== index)); setResults([]) }} aria-label={`Remove ${file.name}`}><X size={15} /></button></div>)}<div className="file-total">{files.length} file{files.length > 1 ? 's' : ''} · {mb(totalSize)} total{reorderable ? ' · use the arrows to set the order' : ''}</div></div>}

        {usesRanges && <div className="pipeline-settings">
          <RangeEditor ranges={ranges} onChange={(next) => { setRanges(next); setResults([]) }} title={rangeTitle} hint={rangeHint} />
          {firstPdf && <PagePicker file={firstPdf} ranges={ranges} onChange={(next) => { setRanges(next); setResults([]) }} />}
          {firstPdf && files.length > 1 && <p className="picker-note">The ranges apply to every PDF. The preview shows the first one.</p>}
        </div>}

        {runSteps.includes('jpg') && <div className="width-picker"><span>JPG size</span>{widths.map((item) => <button type="button" key={item.value} className={jpgWidth === item.value ? 'active' : ''} onClick={() => { setJpgWidth(item.value); setResults([]) }}>{item.label}<small>{item.hint} wide</small></button>)}</div>}

        {error && <p className="nc-error" role="alert">{error}</p>}
        <div className="workbench-actions"><button className="nc-run" disabled={busy || !files.length || !!pipelineProblem} onClick={run}>{busy ? <><RefreshCw size={15} className="spin" /> Working {progress}% · {formatTime(liveMs)}</> : <><Sparkles size={15} /> Run {active.label}</>}</button>{results.length > 0 && !busy && <button className="nc-secondary" onClick={downloadAll}><Download size={15} /> {results.length > 1 ? `Download all (${results.length}) as ZIP` : 'Download'}</button>}</div>
        {busy && <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>}

        {results.length > 0 && <div className="result-panel" id="results">
          <div className="result-heading"><span><Check size={16} /> Ready to download</span><small>{results.length} file{results.length > 1 ? 's' : ''} · {mb(resultSize)}</small></div>
          {elapsed > 0 && <div className="run-timer"><span className="run-timer-icon" aria-hidden="true">⏱</span><div><b>{formatTime(elapsed)}</b><small>Converted from scratch, start to finish · {files.length} file{files.length > 1 ? 's' : ''} in → {results.length} file{results.length > 1 ? 's' : ''} out</small></div></div>}
          {imageResults.length > 0 && <div className="result-grid">{results.map((result, index) => result.kind === 'image' && <figure key={`${result.name}-${index}`}><button type="button" className="result-thumb" onClick={() => setPreview(index)} aria-label={`Preview ${result.name}`}><img src={resultUrls[index]} alt={result.name} loading="lazy" /><span><Eye size={14} /></span></button><figcaption><b>{result.name}</b><small>{result.meta}</small></figcaption><button type="button" className="result-download" onClick={() => download(result.blob, result.name)} aria-label={`Download ${result.name}`}><Download size={14} /></button></figure>)}</div>}
          {results.map((result, index) => result.kind !== 'image' && <div className="result-row" key={`${result.name}-${index}`}><div><b>{result.name}</b><small>{result.meta} · {mb(result.blob.size)}</small></div><button onClick={() => download(result.blob, result.name)} aria-label={`Download ${result.name}`}><Download size={16} /></button></div>)}
        </div>}
      </section>
    </div></section>
    <section id="tools" className="nc-tool-showcase"><div className="nc-showcase-copy"><p className="nc-kicker">Built for momentum</p><h2>Small actions.<br /><em>Remarkable finish.</em></h2><p>From the first upload to the final download, every state is designed to keep you oriented. The result is less friction and more confidence in the file you send next.</p><a className="nc-primary dark" href="#studio">Open the studio <ArrowRight size={14} /></a></div><div className="nc-feature-cards"><article><span>01</span><strong>Order matters</strong><p>Arrange source files before merging. The final PDF follows your sequence exactly.</p></article><article><span>02</span><strong>Pages become assets</strong><p>Export pages as high-quality JPG files, individually or as one downloadable archive.</p></article><article><span>03</span><strong>Keep moving</strong><p>Finish one file, then move straight to the next.</p></article></div></section>
    <section id="method" className="nc-method"><div><p className="nc-kicker">The method</p><h2>Clarity is<br /><em>a feature.</em></h2></div><div className="method-steps"><div><b>01</b><span>Select</span><p>Pick the operation that matches the job.</p></div><div><b>02</b><span>Shape</span><p>Add files, set the order, and check the input.</p></div><div><b>03</b><span>Release</span><p>Download the result, or keep going with another file.</p></div></div></section>

    {preview !== null && results[preview] && <div className="nc-lightbox" role="dialog" aria-label={results[preview].name} onClick={() => setPreview(null)}><figure onClick={(event) => event.stopPropagation()}><img src={resultUrls[preview]} alt={results[preview].name} /><figcaption><span><b>{results[preview].name}</b> · {results[preview].meta}</span><span><button type="button" onClick={() => download(results[preview].blob, results[preview].name)}><Download size={14} /> Download</button><button type="button" onClick={() => setPreview(null)} aria-label="Close preview"><X size={16} /></button></span></figcaption></figure></div>}

    <div className="ncx-ticker" aria-hidden="true">
      <div className="ncx-ticker-track">
        {[0, 1].map((loop) => (
          <span key={loop}>
            {tickerWords.map((word) => (
              <b key={`${loop}-${word}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 28 }}>{word}<i /></b>
            ))}
          </span>
        ))}
      </div>
    </div>

    <footer className="ncx-footer">
      <div className="ncx-aurora a" aria-hidden="true" />
      <div className="ncx-aurora b" aria-hidden="true" />
      <div className="ncx-aurora c" aria-hidden="true" />
      {[
        { left: '18%', top: '30%', delay: '0s' },
        { left: '34%', top: '62%', delay: '1.4s' },
        { left: '57%', top: '22%', delay: '2.6s' },
        { left: '73%', top: '54%', delay: '.7s' },
        { left: '88%', top: '36%', delay: '3.3s' },
        { left: '46%', top: '78%', delay: '2s' },
      ].map((dust, index) => (
        <span key={index} className="ncx-dust" style={{ left: dust.left, top: dust.top, animationDelay: dust.delay }} aria-hidden="true" />
      ))}

      <div className="ncx-grid">
        <div>
          <a href="#top" className="ncx-lockup" aria-label="DBMCI One">
            <img src="/dbmci-one-logo.png" alt="DBMCI One" width={200} height={81} />
          </a>

          <p className="ncx-tag">Merge, split, convert, and prepare documents right in your browser. Nothing is uploaded to a server.</p>

          <a href="#studio" className="ncx-cta" onClick={() => chooseTool('pipeline')}>
            Open PDF Alchemy <ArrowRight size={14} />
          </a>
        </div>

        <div>
          <p className="ncx-colhead">Tools</p>
          <ul className="ncx-list">
            {tools.filter((item) => item.id !== 'pipeline').map((item) => (
              <li key={item.id}>
                <a href="#studio" className="ncx-link" onClick={() => chooseTool(item.id)}><i>›</i>{item.label}</a>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="ncx-colhead">Workspace</p>
          <ul className="ncx-list">
            <li><a href="#studio" className="ncx-link" onClick={() => chooseTool('pipeline')}><i>›</i>PDF Alchemy</a></li>
            <li><a href="#tools" className="ncx-link"><i>›</i>Why NoteCraft</a></li>
            <li><a href="#method" className="ncx-link"><i>›</i>How it works</a></li>
            <li><a href="#top" className="ncx-link"><i>›</i>Back to top</a></li>
          </ul>
        </div>
      </div>

      <div className="ncx-base">
        <p>© 2026 DBMCI One. Document tools for everyday work.</p>
        <p className="ncx-live"><i />Processed locally in your browser</p>
      </div>
    </footer>
  </main>
}
