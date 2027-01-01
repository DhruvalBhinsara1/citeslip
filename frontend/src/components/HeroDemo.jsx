import { FileText } from 'lucide-react'

/* What CiteSlip does, in one picture: a page, the line that answers, and the cited reply.
   It matches the real answer the sample PDF gives. */
export default function HeroDemo() {
  return (
    <div
      className="hero-demo"
      role="img"
      aria-label="Example: asked how much water a roof can collect, CiteSlip answers about 800 litres and cites Rainwater guide.pdf, page 2"
    >
      <div className="demo-page" aria-hidden="true">
        <b>How much water you can collect</b>
        <i style={{ width: '94%' }} /><i style={{ width: '88%' }} /><i style={{ width: '62%' }} />
        <p><mark>A roof of 100 square metres collects about 800 litres from 10 millimetres of rain.</mark></p>
        <i style={{ width: '91%' }} /><i style={{ width: '74%' }} />
        <span>2</span>
      </div>
      <div className="demo-slip" aria-hidden="true">
        <small>How much can my roof collect?</small>
        <strong>About 800 litres from every 10&nbsp;mm of rain.</strong>
        <span><FileText size={13} /> Rainwater guide.pdf <b>p. 2</b></span>
      </div>
    </div>
  )
}
