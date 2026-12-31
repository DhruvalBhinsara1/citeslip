export function Skeleton({ className = '', style }) {
  return <span className={`skel${className ? ` ${className}` : ''}`} style={style} aria-hidden="true" />
}

export function SourceListSkeleton({ count = 3 }) {
  return (
    <ul className="skel-doc-list" role="status" aria-label="Loading sources">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="skel-doc-row">
          <Skeleton className="skel-icon" />
          <Skeleton className="skel-line" style={{ width: `${[74, 58, 66][i % 3]}%` }} />
          <Skeleton className="skel-pill" />
        </li>
      ))}
    </ul>
  )
}

export function GuideSkeleton({ count = 4 }) {
  return (
    <div className="skel-guide" role="status" aria-label="Loading app guide">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skel-guide-section">
          <Skeleton className="skel-line is-title" style={{ width: `${[38, 46, 32, 42][i % 4]}%` }} />
          <Skeleton className="skel-line" style={{ width: '96%' }} />
          <Skeleton className="skel-line" style={{ width: `${[84, 72, 90, 78][i % 4]}%` }} />
        </div>
      ))}
    </div>
  )
}

export function DocPreviewSkeleton() {
  return (
    <div className="skel-doc-preview" role="status" aria-label="Loading document preview">
      {[0, 1].map((card) => (
        <div key={card} className="skel-page-card">
          <div className="skel-page-head">
            <Skeleton className="skel-pill is-wide" />
          </div>
          <div className="skel-page-body">
            <Skeleton className="skel-line" style={{ width: '92%' }} />
            <Skeleton className="skel-line" style={{ width: '98%' }} />
            <Skeleton className="skel-line" style={{ width: '81%' }} />
            <Skeleton className="skel-line" style={{ width: '64%' }} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function AnswerSkeleton({ stageLabel, StageIcon }) {
  return (
    <div className="assistant-card answer-skel-card">
      <div className="answer-skel-head">
        {StageIcon && <StageIcon size={14} className="answer-skel-icon" aria-hidden="true" />}
        <span>{stageLabel}</span>
        <span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>
      </div>
      <div className="answer-skel-lines" aria-hidden="true">
        <Skeleton className="skel-line" style={{ width: '94%' }} />
        <Skeleton className="skel-line" style={{ width: '82%' }} />
        <Skeleton className="skel-line" style={{ width: '56%' }} />
      </div>
    </div>
  )
}
