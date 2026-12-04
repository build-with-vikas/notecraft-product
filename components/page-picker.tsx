'use client'

import { useEffect, useMemo, useState } from 'react'
import { compressPages, openPdfForRendering, parsePageSelection } from '@/lib/pdf-tools'

const MAX_THUMBS = 400

/** Thumbnail grid of a PDF. Clicking a page adds or removes it from the ranges. */
export function PagePicker({ file, ranges, onChange, onPageCount, label = 'Pick the taught pages' }: { file: File; ranges: string[]; onChange: (ranges: string[]) => void; onPageCount?: (count: number) => void; label?: string }) {
  const [thumbs, setThumbs] = useState<string[]>([])
  const [pageCount, setPageCount] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    setThumbs([]); setPageCount(0); setFailed(false)
    ;(async () => {
      let pdf: Awaited<ReturnType<typeof openPdfForRendering>> | null = null
      try {
        pdf = await openPdfForRendering(file)
        if (cancelled) return
        setPageCount(pdf.numPages); onPageCount?.(pdf.numPages)
        const rendered: string[] = []
        for (let pageNumber = 1; pageNumber <= Math.min(pdf.numPages, MAX_THUMBS); pageNumber++) {
          if (cancelled) return
          const page = await pdf.getPage(pageNumber)
          const viewport = page.getViewport({ scale: 150 / page.getViewport({ scale: 1 }).width })
          const canvas = document.createElement('canvas')
          canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height)
          const context = canvas.getContext('2d')!
          context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height)
          await page.render({ canvas, canvasContext: context, viewport } as Parameters<typeof page.render>[0]).promise
          rendered.push(canvas.toDataURL('image/jpeg', 0.7))
          page.cleanup()
          if (pageNumber % 4 === 0 || pageNumber === pdf.numPages) setThumbs([...rendered])
        }
        setThumbs([...rendered])
      } catch {
        if (!cancelled) setFailed(true)
      } finally {
        pdf?.close()
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file])

  const groups = useMemo(() => pageCount ? ranges.map((range) => parsePageSelection(range, pageCount)) : [], [ranges, pageCount])
  const groupOf = useMemo(() => { const map = new Map<number, number>(); groups.forEach((pages, index) => pages.forEach((page) => { if (!map.has(page)) map.set(page, index) })); return map }, [groups])
  const selectedCount = groupOf.size

  function toggle(index: number) {
    const selected = new Set(groupOf.keys())
    if (selected.has(index)) selected.delete(index); else selected.add(index)
    const next = compressPages([...selected])
    onChange(next.length ? next : [''])
  }

  if (failed) return <p className="picker-note">Page preview isn't available for this PDF. You can still type the page ranges.</p>
  if (!pageCount) return <div className="page-picker loading"><span className="picker-note">Loading page preview…</span></div>

  return <div className="page-picker">
    <div className="picker-head">
      <span><b>{label}</b> · click to select, click again to remove</span>
      <span className="picker-actions">
        <em>{selectedCount} of {pageCount} selected</em>
        <button type="button" onClick={() => onChange(compressPages(Array.from({ length: pageCount }, (_, index) => index)))}>All</button>
        <button type="button" onClick={() => onChange([''])}>Clear</button>
      </span>
    </div>
    <div className="picker-grid">
      {Array.from({ length: Math.min(pageCount, MAX_THUMBS) }, (_, index) => {
        const group = groupOf.get(index)
        return <button type="button" key={index} className={group !== undefined ? 'picker-page selected' : 'picker-page'} onClick={() => toggle(index)} aria-pressed={group !== undefined} aria-label={`Page ${index + 1}`}>
          {thumbs[index] ? <img src={thumbs[index]} alt="" /> : <span className="picker-blank" />}
          <span className="picker-num">{index + 1}</span>
          {group !== undefined && <span className="picker-badge">R{group + 1}</span>}
        </button>
      })}
    </div>
    {pageCount > MAX_THUMBS && <p className="picker-note">Showing the first {MAX_THUMBS} pages. Type ranges for later pages.</p>}
  </div>
}

export function RangeEditor({ ranges, onChange, title, hint }: { ranges: string[]; onChange: (ranges: string[]) => void; title?: string; hint: string }) {
  return <div className="range-editor">
    {title && <label>{title}</label>}
    <p>{hint}</p>
    <div className="range-list">
      {ranges.map((range, index) => <div className="range-row" key={`range-${index}`}>
        <span>R{index + 1}</span>
        <input inputMode="text" value={range} onChange={(event) => onChange(ranges.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} placeholder="e.g. 1-3" aria-label={`Page range ${index + 1}`} />
        {ranges.length > 1 && <button type="button" onClick={() => onChange(ranges.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove range ${index + 1}`}>×</button>}
      </div>)}
      <button type="button" className="add-range" onClick={() => onChange([...ranges, ''])}>+ Add range</button>
    </div>
  </div>
}
