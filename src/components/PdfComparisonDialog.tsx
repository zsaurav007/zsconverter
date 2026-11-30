'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

export type ComparisonKind = 'ocr' | 'clean' | 'watermarks';
export type ComparisonFrame = { before: string; after: string; warnings: string[] };
export type Comparison = {
  kind: ComparisonKind;
  pageIndex: number;
  frame?: ComparisonFrame;
  error?: string;
};

const titles = { ocr: 'OCR preview', clean: 'Cleaned Word preview', watermarks: 'Watermark cleanup preview' };
const navigationButton = 'inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-slate-300 p-2 text-slate-700 hover:bg-slate-100 disabled:opacity-40';

function ComparisonSurface({ frame }: { frame: ComparisonFrame }) {
  const [showOriginal, setShowOriginal] = useState(false);
  const release = () => setShowOriginal(false);
  return (
    <>
      <button
        type="button"
        aria-label="Hold to see original"
        aria-pressed={showOriginal}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setShowOriginal(true);
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onBlur={release}
        onContextMenu={event => event.preventDefault()}
        onKeyDown={event => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            setShowOriginal(true);
          }
        }}
        onKeyUp={event => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            release();
          }
        }}
        className="relative block h-[min(59dvh,660px)] w-full touch-none select-none overflow-hidden rounded-lg border border-slate-200 bg-slate-100 [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6384A3]"
      >
        <img src={frame.after} alt="Page after processing" draggable={false} aria-hidden={showOriginal}
          className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${showOriginal ? 'opacity-0' : 'opacity-100'}`} />
        <img src={frame.before} alt="Original page" draggable={false} aria-hidden={!showOriginal}
          className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${showOriginal ? 'opacity-100' : 'opacity-0'}`} />
        <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-slate-900 px-2 py-1 text-xs font-semibold text-white">
          {showOriginal ? 'Before · Original' : 'After · Preview'}
        </span>
      </button>
      <p className="text-center text-xs text-slate-600">Press and hold the preview, Space, or Enter to see the original. Release to see the result.</p>
    </>
  );
}

export default function PdfComparisonDialog({ comparison, pageCount, busy, progress, onNavigate, onClose }: {
  comparison: Comparison; pageCount: number; busy: boolean; progress: string;
  onNavigate: (pageIndex: number) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const close = () => {
    ref.current?.close();
    onClose();
  };
  return (
    <dialog ref={ref} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); close(); }}
      className="m-auto max-h-[calc(100dvh_-_1rem)] w-[calc(100%_-_1rem)] max-w-[52rem] overflow-auto rounded-xl border border-slate-200 bg-white p-3 text-slate-900 shadow-2xl backdrop:bg-slate-900/60 sm:p-5">
      <div className="space-y-3">
        <header className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-bold">{titles[comparison.kind]}</h2>
          <button type="button" aria-label="Close preview" onClick={close} className={navigationButton}><X className="h-5 w-5" /></button>
        </header>
        <nav aria-label="Preview pages" className="flex items-center justify-center gap-3">
          <button type="button" aria-label="Previous preview page" disabled={busy || comparison.pageIndex === 0}
            onClick={() => onNavigate(comparison.pageIndex - 1)} className={navigationButton}><ChevronLeft className="h-5 w-5" /></button>
          <span className="text-sm font-semibold tabular-nums">Page {comparison.pageIndex + 1} of {pageCount}</span>
          <button type="button" aria-label="Next preview page" disabled={busy || comparison.pageIndex + 1 >= pageCount}
            onClick={() => onNavigate(comparison.pageIndex + 1)} className={navigationButton}><ChevronRight className="h-5 w-5" /></button>
        </nav>
        {comparison.frame && <ComparisonSurface key={comparison.frame.after} frame={comparison.frame} />}
        {busy && <p role="status" className="rounded-lg bg-slate-100 p-5 text-center text-sm">{progress || 'Preparing preview…'}</p>}
        {comparison.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{comparison.error}</p>}
        {comparison.frame && comparison.kind !== 'watermarks' && (
          <p className="text-xs text-slate-500">Word fonts and spacing may vary.</p>
        )}
        {comparison.frame?.warnings.map((warning, index) => <p key={index} className="text-xs text-amber-800">{warning}</p>)}
      </div>
    </dialog>
  );
}
