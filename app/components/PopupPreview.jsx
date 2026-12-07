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
${scope} .rg-shade { position: absolute; inset: 0; background: rgba(40,32,28,.38); backdrop-filter: blur(6px); z-index: 4; }
${scope} .rg-solid .rg-shade { background: var(--rg-accent); opacity: .94; backdrop-filter: none; }
${scope} .rg-image .rg-shade { background-size: cover; background-position: center; backdrop-filter: none; }
${scope} .rg { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 330px; max-width: calc(100% - 24px); border-radius: 28px; background: rgba(140,128,120,.6); backdrop-filter: blur(18px); border: 1px solid rgba(255,255,255,.35); box-shadow: 0 24px 60px rgba(0,0,0,.35); z-index: 5; font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; overflow: hidden; display: flex; flex-direction: column; color: #fff; }
${scope} .rg.rg-store-font { font-family: inherit; }
${scope} .rg-x { position: absolute; top: 10px; right: 10px; width: 26px; height: 26px; border-radius: 13px; background: rgba(255,255,255,.35); color: #3b3236; font-size: 12px; display: flex; align-items: center; justify-content: center; }
${scope} .rg-top { padding: 28px 18px 14px; text-align: center; flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; }
${scope} .rg-logo { height: 34px; max-width: 150px; object-fit: contain; display: block; }
${scope} .rg-mono { width: 42px; height: 42px; border-radius: 12px; background: var(--rg-accent); color: var(--rg-on-accent); display: inline-flex; align-items: center; justify-content: center; font-weight: 800; font-size: 15px; }
${scope} .rg-title { margin: 14px 0 0; font-size: 23px; font-weight: 800; letter-spacing: -.01em; line-height: 1.15; }
${scope} .rg-msg { margin: 5px 0 0; font-size: 13px; opacity: .92; }
${scope} .rg-card { margin: 0 8px 8px; background: #fff; color: #1e2430; border-radius: 20px; padding: 16px 14px 9px; display: flex; flex-direction: column; gap: 9px; text-align: center; }
${scope} .rg-ct { font-size: 16px; font-weight: 700; }
${scope} .rg-cm { font-size: 12px; color: #5e5458; margin-top: -5px; }
${scope} .rg-field { display: flex; align-items: center; height: 40px; border: 1px solid #dcd6d9; border-radius: 11px; font-size: 12.5px; color: #a8a1a5; }
${scope} .rg-field b { font-weight: 400; color: #1f1a1c; padding: 0 10px; border-right: 1px solid #dcd6d9; margin-right: 10px; }
${scope} .rg-consent { display: flex; align-items: center; justify-content: center; gap: 6px; font-size: 11px; color: #3b3236; text-align: left; }
${scope} .rg-consent i { flex-shrink: 0; width: 12px; height: 12px; border: 1.5px solid #8a8186; border-radius: 3px; }
${scope} .rg-btn { height: 40px; border-radius: 11px; background: var(--rg-accent); color: var(--rg-on-accent); font-size: 13px; font-weight: 600; display: flex; align-items: center; justify-content: center; }
${scope} .rg-foot { display: flex; justify-content: space-between; align-items: center; font-size: 9.5px; color: #8a8186; padding-top: 2px; }
${scope} .rg-foot b { color: #1f1a1c; font-weight: 600; }
${scope} .rg-wheel { display: block; margin: 10px auto 0; width: 140px; height: 140px; }
${scope} .rg-scratch { margin: 12px auto 0; width: 190px; height: 86px; border-radius: 14px; background: linear-gradient(135deg,#b9b1b5,#8f868b); color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 12.5px; }
${scope}.rp-mobile .rg { left: 8px; right: 8px; top: 8px; bottom: 8px; transform: none; width: auto; max-width: none; }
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

// Prize wheel drawn from the slice labels, alternating the brand colour and white.
export function WheelSvg({ labels = [], accent = "#111111", className = "rg-wheel" }) {
  const n = Math.max(2, labels.length), c = 100, r = 96, parts = [];
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / n) * 2 * Math.PI - Math.PI / 2, am = (a0 + a1) / 2;
    const dark = i % 2 === 0;
    const tx = c + 60 * Math.cos(am), ty = c + 60 * Math.sin(am), deg = (am * 180) / Math.PI + 90;
    parts.push(<path key={`p${i}`} d={`M${c} ${c} L${(c + r * Math.cos(a0)).toFixed(1)} ${(c + r * Math.sin(a0)).toFixed(1)} A${r} ${r} 0 0 1 ${(c + r * Math.cos(a1)).toFixed(1)} ${(c + r * Math.sin(a1)).toFixed(1)} Z`} fill={dark ? accent : "#ffffff"} />);
    parts.push(<text key={`t${i}`} x={tx.toFixed(1)} y={ty.toFixed(1)} transform={`rotate(${deg.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)})`} textAnchor="middle" dominantBaseline="middle" fontSize="11" fontWeight="800" fill={dark ? onAccent(accent) : "#1f1a1c"}>{labels[i] || ""}</text>);
  }
  return <svg className={className} viewBox="0 0 200 200" aria-hidden="true">{parts}<circle cx="100" cy="100" r="96" fill="none" stroke="#fff" strokeWidth="4" /><circle cx="100" cy="100" r="16" fill="#fff" /><circle cx="100" cy="100" r="7" fill={accent} /><path d="M100 14 L92 0 L108 0 Z" fill="#fff" /></svg>;
}

export function rewardLabel(d) {
  if (!d || !d.reward_type || d.reward_type === "none") return "Surprise offer";
  if (d.reward_type === "percent") return `${d.reward_value}% OFF`;
  if (d.reward_type === "fixed") return `${(d.country || "IN") === "IN" ? "₹" : ""}${d.reward_value} OFF`;
  if (d.reward_type === "free_shipping") return "FREE SHIPPING";
  return "FREE GIFT";
}

// Lead popup v3 "glass" shell: blurred page, brand logo, headline, game, white card.
export function GlassMarkup({ s, brand = {}, storeName = "Your store", storeLogo = "" }) {
  const accent = brand.accent || s.accent || "#111111";
  const logo = s.logo_url || brand.logo_url || storeLogo;
  const style = { "--rg-accent": accent, "--rg-on-accent": onAccent(accent) };
  const cc = { IN: "+91", US: "+1", GB: "+44", AE: "+971", SG: "+65", AU: "+61" }[s.country || "IN"] || "+91";
  const initials = String(storeName || "S").trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("");
  const bg = brand.bg_style === "solid" ? "rg-solid" : brand.bg_style === "image" && brand.bg_image_url ? "rg-image" : "";
  return (
    <div className={bg} style={style}>
      <div className="rg-shade" style={bg === "rg-image" ? { backgroundImage: `url("${brand.bg_image_url}")` } : undefined} />
      <div className={`rg${brand.font === "store" ? " rg-store-font" : ""}`} role="dialog">
        <span className="rg-x">✕</span>
        <div className="rg-top">
          {logo ? <img className="rg-logo" src={logo} alt="" /> : <span className="rg-mono">{initials}</span>}
          <p className="rg-title">{s.title}</p>
          {s.message ? <p className="rg-msg">{s.message}</p> : null}
          {s.game === "spin" ? <WheelSvg labels={(s.prizes || []).map((p) => p.label)} accent={accent} /> : null}
          {s.game === "scratch" ? <div className="rg-scratch">Scratch to reveal · {rewardLabel(s)}</div> : null}
        </div>
        <div className="rg-card">
          {s.card_title ? <div className="rg-ct">{s.card_title}</div> : null}
          {s.card_message ? <div className="rg-cm">{s.card_message}</div> : null}
          <div className="rg-field"><b>{s.collect === "email" ? "@" : cc}</b>{s.collect === "email" ? "you@email.com" : s.collect === "either" ? "Phone number or email" : "Phone number"}</div>
          {s.consent_text ? <div className="rg-consent"><i /><span>{s.consent_text}</span></div> : null}
          <div className="rg-btn">{s.button_text}</div>
          <div className="rg-foot"><span>T&amp;C | Privacy</span>{s.show_brand ? <b>🛡 Secured by Retner</b> : <span />}</div>
        </div>
      </div>
    </div>
  );
}

export function PopupMarkup({ s, kind = "push", storeName = "Your store", storeLogo = "", brand = null }) {
  if (kind === "lead" && s.layout === "glass") return <GlassMarkup s={s} brand={brand || {}} storeName={storeName} storeLogo={storeLogo} />;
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

export default function PopupPreview({ settings, kind = "push", storeName, storeLogo, url = "yourstore.com", height = 300, mobile = false, brand = null }) {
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
        <PopupMarkup s={settings} kind={kind} storeName={storeName} storeLogo={storeLogo} brand={brand} />
      </div>
    </div>
  );
}
