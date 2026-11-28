// Renders the storefront subscribe popup exactly as the embed does, from the
// same settings object (backend/popups.js). Keep the CSS in step with
// extensions/push-notification-popup/blocks/popup.liquid (.rp-* rules).
import { useMemo } from "react";

export const LOGO_FALLBACK = "https://push-retner.vercel.app/logo.png";

export function popupCss(scope = ".rp-scope") {
  return `
${scope} .rp { position: absolute; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: var(--rp-text); background: var(--rp-bg); border-radius: var(--rp-radius); box-shadow: 0 20px 60px rgba(0,0,0,.18), 0 4px 16px rgba(0,0,0,.12); overflow: hidden; width: 320px; max-width: calc(100% - 24px); z-index: 5; }
${scope} .rp.rp-corner { bottom: 16px; right: 16px; }
${scope} .rp.rp-corner.rp-left { right: auto; left: 16px; }
${scope} .rp.rp-center { left: 50%; top: 50%; transform: translate(-50%, -50%); width: 360px; }
${scope} .rp.rp-topbar { top: 0; left: 0; right: 0; width: auto; max-width: none; border-radius: 0; box-shadow: 0 6px 24px rgba(0,0,0,.15); }
${scope} .rp-shade { position: absolute; inset: 0; background: rgba(17,24,39,.45); z-index: 4; }
${scope} .rp-head { display: flex; align-items: center; gap: 10px; padding: 12px 14px; color: #fff; background: var(--rp-accent); }
${scope} .rp-head.rp-gradient { background: linear-gradient(120deg, var(--rp-accent), #f97316); }
${scope} .rp-head.rp-none { background: transparent; color: var(--rp-text); padding-bottom: 0; }
${scope} .rp-logo { width: 36px; height: 36px; border-radius: 9px; object-fit: cover; background: rgba(255,255,255,.25); flex-shrink: 0; }
${scope} .rp-store { font-weight: 700; font-size: 14px; flex: 1; }
${scope} .rp-x { width: 26px; height: 26px; border-radius: 50%; background: rgba(127,127,127,.25); display: inline-flex; align-items: center; justify-content: center; font-size: 13px; line-height: 1; flex-shrink: 0; }
${scope} .rp-body { padding: 16px 16px 12px; }
${scope} .rp-center .rp-body { padding: 18px 20px 16px; text-align: center; }
${scope} .rp-center .rp-head { justify-content: center; }
${scope} .rp-center .rp-head .rp-x { position: absolute; top: 10px; right: 10px; }
${scope} .rp-center .rp-logo { width: 56px; height: 56px; border-radius: 14px; }
${scope} .rp-center .rp-store { display: none; }
${scope} .rp-title { display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 700; line-height: 1.3; margin: 0; }
${scope} .rp-center .rp-title { justify-content: center; font-size: 18px; }
${scope} .rp-bell { font-size: 24px; display: inline-block; animation: rpBell 2s ease-in-out infinite; transform-origin: top center; }
@keyframes rpBell { 0%,100% { transform: rotate(0) } 10% { transform: rotate(14deg) } 20% { transform: rotate(-12deg) } 30% { transform: rotate(10deg) } 40% { transform: rotate(-8deg) } 50% { transform: rotate(6deg) } 60% { transform: rotate(0) } }
${scope} .rp-msg { font-size: 13px; margin: 6px 0 0; opacity: .78; line-height: 1.5; }
${scope} .rp-badge { display: inline-flex; align-items: center; gap: 6px; background: linear-gradient(135deg, #fff3cd, #ffe08a); border: 1px solid #f0c040; border-radius: 8px; padding: 7px 12px; margin: 12px 0 0; font-size: 12px; font-weight: 700; color: #7c5200; }
${scope} .rp-field { display: flex; align-items: center; gap: 6px; margin-top: 14px; border: 1px solid rgba(127,127,127,.35); border-radius: 10px; padding: 10px 12px; font-size: 14px; background: rgba(255,255,255,.6); color: inherit; text-align: left; }
${scope} .rp-field small { opacity: .6; }
${scope} .rp-topbar .rp-field { display: none; }
${scope} .rp-actions { display: flex; gap: 8px; margin-top: 14px; }
${scope} .rp-center .rp-actions { flex-direction: column; }
${scope} .rp-allow { background: var(--rp-accent); color: var(--rp-on-accent); border: 0; padding: 11px 16px; border-radius: calc(var(--rp-radius) * .6 + 4px); font-weight: 700; font-size: 13px; flex: 1; text-align: center; }
${scope} .rp-later { background: transparent; border: 1px solid rgba(127,127,127,.35); padding: 11px 14px; border-radius: calc(var(--rp-radius) * .6 + 4px); font-size: 12px; opacity: .7; text-align: center; }
${scope} .rp-brand { text-align: center; margin-top: 12px; font-size: 10px; opacity: .6; letter-spacing: .3px; }
${scope} .rp-topbar .rp-head { display: none; }
${scope} .rp-topbar .rp-body { display: flex; align-items: center; gap: 14px; padding: 10px 16px; }
${scope} .rp-topbar .rp-msg { margin: 0; flex: 1; }
${scope} .rp-topbar .rp-title { font-size: 14px; white-space: nowrap; }
${scope} .rp-topbar .rp-badge, ${scope} .rp-topbar .rp-brand { display: none; }
${scope} .rp-topbar .rp-actions { margin: 0; }
${scope} .rp-topbar .rp-allow { padding: 8px 14px; flex: none; }
${scope} .rp-topbar .rp-later { padding: 8px 10px; }
${scope} .rp.rp-sheet { left: 50%; top: 50%; transform: translate(-50%, -50%); width: 380px; text-align: center; }
${scope} .rp-sheet .rp-ribbon { background: #111827; color: #fff; font-size: 12px; font-weight: 600; text-align: center; padding: 7px 12px; letter-spacing: .2px; }
${scope} .rp-sheet .rp-head { justify-content: center; padding: 22px 16px 6px; background: transparent; color: var(--rp-text); position: relative; }
${scope} .rp-sheet .rp-head .rp-x { position: absolute; top: 10px; right: 10px; }
${scope} .rp-sheet .rp-logo { width: 96px; height: 56px; border-radius: 0; object-fit: contain; background: transparent; }
${scope} .rp-sheet .rp-store { display: none; }
${scope} .rp-sheet .rp-body { padding: 8px 22px 18px; }
${scope} .rp-sheet .rp-title { justify-content: center; font-size: 20px; font-weight: 600; }
${scope} .rp-sheet .rp-msg { font-size: 13.5px; }
${scope} .rp-sheet .rp-actions { flex-direction: column; margin-top: 16px; }
${scope} .rp-sheet .rp-allow { padding: 15px 16px; font-size: 15px; border-radius: 12px; }
${scope} .rp-sheet .rp-later { border: 0; opacity: .55; padding: 6px; }
${scope} .rp-fine { display: none; font-size: 11.5px; opacity: .7; margin-top: 10px; }
${scope} .rp-sheet .rp-fine, ${scope} .rp-center .rp-fine { display: block; }
${scope} .rp-fine::before { content: "☑ "; }
`;
}

// Readable text colour on top of the accent (white on dark accents, dark on light ones).
export function onAccent(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
  if (!m) return "#ffffff";
  const [r, g, b] = [1, 2, 3].map((i) => parseInt(m[i], 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.6 ? "#111827" : "#ffffff";
}

export function PopupMarkup({ s, kind = "push", storeName = "Your store", storeLogo = "" }) {
  const logo = s.logo_url || storeLogo || LOGO_FALLBACK;
  const style = { "--rp-accent": s.accent, "--rp-bg": s.bg, "--rp-text": s.text, "--rp-radius": `${s.radius}px`, "--rp-on-accent": onAccent(s.accent) };
  const cls = `rp rp-${s.layout}${s.position === "left" ? " rp-left" : ""}`;
  const header = kind === "lead" ? "none" : s.header;
  if (kind === "lead") {
    const cc = { IN: "+91", US: "+1", GB: "+44", AE: "+971", SG: "+65", AU: "+61" }[s.country || "IN"] || "+91";
    return (
      <>
        {(s.layout === "center" || s.layout === "sheet") && <div className="rp-shade" />}
        <div className={cls} style={style} role="dialog">
          {s.layout === "sheet" && s.ribbon_text ? <div className="rp-ribbon">{s.ribbon_text}</div> : null}
          <div className="rp-head rp-none"><img className="rp-logo" src={logo} alt="" /><span className="rp-store">{storeName}</span><span className="rp-x">✕</span></div>
          <div className="rp-body">
            <p className="rp-title"><span>{s.title}</span></p>
            {s.message ? <p className="rp-msg">{s.message}</p> : null}
            <div className="rp-field">{s.collect === "email" ? "✉️ " : s.collect === "either" ? "📱 " : `${cc} `}<small>{s.collect === "email" ? "you@email.com" : s.collect === "either" ? "Phone number or email" : "98765 43210"}</small></div>
            {s.consent_text ? <div className="rp-fine">{s.consent_text}</div> : null}
            <div className="rp-actions"><span className="rp-allow">{s.button_text}</span><span className="rp-later">{s.skip_text}</span></div>
            {s.show_brand ? <div className="rp-brand">Powered by Retner.ai</div> : null}
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      {(s.layout === "center" || s.layout === "sheet") && <div className="rp-shade" />}
      <div className={cls} style={style} role="dialog">
        {s.layout === "sheet" && s.ribbon_text ? <div className="rp-ribbon">{s.ribbon_text}</div> : null}
        <div className={`rp-head rp-${header}`}>
          <img className="rp-logo" src={logo} alt="" />
          <span className="rp-store">{storeName}</span>
          <span className="rp-x">✕</span>
        </div>
        <div className="rp-body">
          <p className="rp-title">{s.show_bell ? <span className="rp-bell">🔔</span> : null}<span>{s.title}</span></p>
          {s.message ? <p className="rp-msg">{s.message}</p> : null}
          {s.badge_text ? <div className="rp-badge"><span>🎁</span>{s.badge_text}</div> : null}
          <div className="rp-actions">
            <span className="rp-allow">{s.show_bell ? "🔔 " : ""}{s.allow_text}</span>
            <span className="rp-later">{s.later_text}</span>
          </div>
          {s.fine_print ? <div className="rp-fine">{s.fine_print}</div> : null}
          {s.show_brand ? <div className="rp-brand">Powered by Retner.ai</div> : null}
        </div>
      </div>
    </>
  );
}

// Browser-window preview with a faint storefront behind the popup.
const MOBILE_CSS = `
.rp-scope.rp-mobile .rp, .rp-scope.rp-mobile .rp.rp-corner, .rp-scope.rp-mobile .rp.rp-center, .rp-scope.rp-mobile .rp.rp-sheet { left: 0; right: 0; bottom: 0; top: auto; transform: none; width: auto; max-width: none; border-radius: var(--rp-radius) var(--rp-radius) 0 0; }
.rp-scope.rp-mobile .rp.rp-topbar { top: 0; bottom: auto; border-radius: 0; }
.rp-scope.rp-mobile .rp-sheet .rp-body { padding-bottom: 26px; }
`;

export default function PopupPreview({ settings, kind = "push", storeName, storeLogo, url = "yourstore.com", height = 300, mobile = false }) {
  const css = useMemo(() => popupCss(".rp-scope") + MOBILE_CSS, []);
  const frame = mobile
    ? { width: 300, margin: "0 auto", borderRadius: 28, border: "8px solid #111827" }
    : { borderRadius: 14, border: "1px solid #e5e7eb" };
  return (
    <div className={"rp-scope" + (mobile ? " rp-mobile" : "")} style={{ ...frame, overflow: "hidden", background: "#fff", boxShadow: "0 8px 30px rgba(17,24,39,.08)" }}>
      <style>{css}</style>
      {!mobile && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: "#f3f4f6", borderBottom: "1px solid #e5e7eb" }}>
          <span style={{ width: 10, height: 10, borderRadius: 5, background: "#f87171" }} /><span style={{ width: 10, height: 10, borderRadius: 5, background: "#fbbf24" }} /><span style={{ width: 10, height: 10, borderRadius: 5, background: "#34d399" }} />
          <div style={{ flex: 1, marginLeft: 8, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 999, padding: "4px 12px", fontSize: 12, color: "#6b7280" }}>🔒 {url}</div>
        </div>
      )}
      <div style={{ position: "relative", height: mobile ? 520 : height, background: "linear-gradient(180deg,#fafafa,#f3f4f6)", overflow: "hidden" }}>
        <div style={{ position: "absolute", inset: 0, padding: 18, opacity: .55 }}>
          <div style={{ height: 14, width: "40%", background: "#e5e7eb", borderRadius: 7, marginBottom: 14 }} />
          <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr 1fr" : "repeat(3,1fr)", gap: 10 }}>
            {[0, 1, 2, 3].map((i) => <div key={i} style={{ height: mobile ? 120 : 90, background: "#e5e7eb", borderRadius: 10 }} />)}
          </div>
        </div>
        <PopupMarkup s={settings} kind={kind} storeName={storeName} storeLogo={storeLogo} />
      </div>
    </div>
  );
}
