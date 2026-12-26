import type { ReactNode } from 'react'

/** 되돌릴 수 없거나 남의 것을 바꾸는 조작 앞의 확인 창 — 무엇이 어떻게 되는지를 보이고 정하게 한다. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = '취소',
  disabled = false,
  onConfirm,
  onCancel,
}: {
  title: string
  children: ReactNode
  confirmLabel: string
  cancelLabel?: string
  disabled?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
      <form
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        data-testid="confirm-dialog"
        className="max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-2xl bg-slate-800 p-6 text-white shadow-xl"
        onSubmit={(e) => {
          e.preventDefault()
          if (!disabled) onConfirm()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
        }}
      >
        <h2 className="text-lg font-semibold">{title}</h2>
        <div className="space-y-3 text-sm text-slate-200">{children}</div>
        <div className="flex gap-2">
          <button
            type="button"
            autoFocus
            onClick={onCancel}
            className="min-h-11 flex-1 rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600"
          >
            {cancelLabel}
          </button>
          <button
            type="submit"
            disabled={disabled}
            className="min-h-11 flex-1 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold hover:bg-red-500 disabled:opacity-40"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>
  )
}
