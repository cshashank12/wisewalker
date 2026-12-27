import { useEffect } from "react";

import type { QuickLogNotice } from "../lib/useQuickLog";

const SUCCESS_VISIBLE_MS = 6000;

export interface NoticeBarProps {
  notice: QuickLogNotice | null;
  onDismiss: () => void;
}

/** A short confirmation or a kind apology after logging; good news fades on its own, trouble stays until the next try. */
export function NoticeBar({ notice, onDismiss }: NoticeBarProps) {
  const tone = notice?.tone;

  useEffect(() => {
    if (tone !== "success") return undefined;
    const id = setTimeout(onDismiss, SUCCESS_VISIBLE_MS);
    return () => clearTimeout(id);
  }, [notice, tone, onDismiss]);

  if (!notice) return null;
  if (notice.tone === "error") {
    return (
      <p className="form-alert" role="alert">
        {notice.text}
      </p>
    );
  }
  return (
    <p className="notice-bar" role="status">
      {notice.text}
    </p>
  );
}

export default NoticeBar;
