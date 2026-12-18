import { css, keyframes } from "hono/css";
import { useEffect, useRef, useState } from "hono/jsx";

type Status = "loading" | "ready" | "error";

/**
 * The hekireki emblem in a thunderstorm, lightning going up from it now and then. three.js
 * and the scene load on demand, so the other pages never pay for them.
 */
export const HekirekiView = () => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let unmount: (() => void) | undefined;
    let cancelled = false;
    import("./scene")
      .then(({ mountHekireki }) => {
        if (cancelled) return;
        unmount = mountHekireki(stage, { onReady: () => setStatus("ready") });
      })
      .catch((error: unknown) => {
        // oxlint-disable-next-line no-console -- the reason is useful when WebGL fails
        console.error(error);
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
      unmount?.();
    };
  }, []);

  return (
    <div class={root}>
      <div ref={stageRef} class={stageClass} data-ready={status === "ready" ? "" : undefined} />
      {status === "loading" && <p class={message}>雷雲を呼んでいます…</p>}
      {status === "error" && (
        <p class={message}>3D を表示できませんでした。WebGL が使えるブラウザで開いてください。</p>
      )}
      {status === "ready" && <p class={hint}>ドラッグで回す ・ ホイールかピンチで寄る</p>}
    </div>
  );
};

const fadeIn = keyframes`
  from { opacity: 0; }
  to { opacity: 1; }
`;

const pulse = keyframes`
  0%, 100% { opacity: 0.45; }
  50% { opacity: 1; }
`;

const root = css`
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: #04050a;
  color: #f5f5f4;
`;

const stageClass = css`
  position: absolute;
  inset: 0;
  opacity: 0;
  touch-action: none;
  &[data-ready] {
    animation: ${fadeIn} 1.2s ease-out forwards;
  }
`;

const message = css`
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  padding: 1.5rem;
  text-align: center;
  font-size: 0.9375rem;
  letter-spacing: 0.08em;
  animation: ${pulse} 1.6s ease-in-out infinite;
`;

const hint = css`
  position: absolute;
  left: 50%;
  bottom: 1rem;
  translate: -50% 0;
  margin: 0;
  font-size: 0.75rem;
  letter-spacing: 0.06em;
  color: rgb(245 245 244 / 0.55);
  pointer-events: none;
  white-space: nowrap;
  animation: ${fadeIn} 2s ease-out both;
`;
