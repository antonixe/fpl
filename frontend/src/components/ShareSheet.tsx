import { Check, Copy, Download, Share2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Dashboard } from '../lib/api'
import { weekPoints } from '../lib/format'
import { planImage } from '../lib/shareImage'
import { Button, Spinner, Toggle } from './ui'

/** Preview of the plan as a picture, with whichever ways to pass it on this browser supports. */
export function ShareSheet({ d, made }: { d: Dashboard; made: number[][] }) {
  const [showTeam, setShowTeam] = useState(true)
  const [img, setImg] = useState<{ file: File; url: string } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const gw = d.meta.next_gw

  // made ahead of the click: browsers only allow sharing and copying straight after one
  useEffect(() => {
    let off = false
    planImage(d, made, showTeam).then(blob => {
      if (off) return
      setImg({ file: new File([blob], `fpl-gw${gw}-plan.png`, { type: 'image/png' }), url: URL.createObjectURL(blob) })
      setCopied(false); setNote(null)
    }).catch(() => { if (!off) setNote("Your browser couldn't make the image. Try a different browser.") })
    return () => { off = true }
  }, [d, made, showTeam, gw])
  useEffect(() => () => { if (img) URL.revokeObjectURL(img.url) }, [img])

  const canShare = useMemo(() => !!img && !!navigator.canShare?.({ files: [img.file] }), [img])
  const canCopy = typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write

  const share = async () => {
    if (!img) return
    try { await navigator.share({ files: [img.file], text: `My GW${gw} plan, made with ${location.host}` }) }
    catch (e) { if ((e as Error).name !== 'AbortError') setNote("Sharing didn't work. Download the image instead.") }
  }
  const copy = async () => {
    if (!img) return
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': img.file })]); setCopied(true); setNote(null) }
    catch { setCopied(false); setNote("Your browser didn't allow copying. Download the image instead.") }
  }
  const download = () => {
    if (!img) return
    const a = document.createElement('a')
    a.href = img.url; a.download = img.file.name; a.click()
  }

  if (!img) return note ? <p className="text-[13px] text-rose-700">{note}</p> : <Spinner label="Drawing your plan…" />
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {canShare && <Button className="flex-1" onClick={share}><Share2 className="size-4" />Share</Button>}
        {canCopy && <Button className="flex-1 whitespace-nowrap" variant={canShare ? 'secondary' : 'primary'} onClick={copy}>
          {copied ? <><Check className="size-4" />Copied</> : <><Copy className="size-4" />Copy image</>}</Button>}
        <Button className="flex-1" variant={canShare || canCopy ? 'secondary' : 'primary'} onClick={download}><Download className="size-4" />Download</Button>
      </div>
      {note && <p role="status" className="text-[12px] text-rose-700">{note}</p>}
      <img src={img.url} className="w-full rounded-xl ring-1 ring-zinc-200"
        alt={`Your gameweek ${gw} plan: transfers, line-up, captain and bench, with ${weekPoints(d).toFixed(1)} projected points`} />
      <Toggle checked={showTeam} onChange={setShowTeam} label="Show my team name" hint="Your own name and FPL ID are never on the image." />
    </div>
  )
}
