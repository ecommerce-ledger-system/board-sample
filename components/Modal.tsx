"use client";

import { useEffect, useId, useRef } from "react";

/** 네이티브 <dialog> 기반 모달. Esc·배경 클릭으로 닫히고 포커스는 브라우저가 가둔다. */
export function Modal({
  open,
  onClose,
  title,
  color,
  wide = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  color: string;
  /** 표가 넓은 모달 (시산표) */
  wide?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // showModal 은 첫 포커스 요소(닫기 버튼)로 포커스를 옮긴다. 추가 폼은 data-autofocus 칸으로 보낸다.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // 배경 클릭
      }}
      aria-labelledby={titleId}
      className={`m-auto ${wide ? "w-[min(96vw,860px)]" : "w-[min(92vw,460px)]"} border-[3px] border-nb-ink bg-nb-paper p-0 text-nb-ink shadow-nb-lg`}
    >
      <div className={`flex items-center justify-between border-b-[3px] border-nb-ink px-4 py-3 ${color}`}>
        <h2 id={titleId} className="font-display text-xl">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="닫기"
          className="nb-press grid h-8 w-8 place-items-center bg-nb-paper text-lg leading-none font-bold"
        >
          ×
        </button>
      </div>
      <div className="max-h-[calc(88vh-4rem)] overflow-y-auto p-5">{open && children}</div>
    </dialog>
  );
}
