// Illustrations and live previews for the setup wizard. Everything is inline
// SVG/HTML so it loads instantly inside the Shopify admin and can show the
// merchant's own store name and logo.
import { Text, BlockStack, InlineStack, Icon, Box } from "@shopify/polaris";
import { NotificationIcon, CartAbandonedIcon, ChartLineIcon, ClockIcon } from "@shopify/polaris-icons";

export const RETNER_LOGO = "https://push-retner.vercel.app/logo.png";

const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");

// A phone showing one web push notification from this store.
export function PhoneNotification({ storeName = "Your store", logo, title = "Weekend sale is live 🎉", body = "20% off everything till Sunday midnight. Tap to shop.", accent = "#4f46e5" }) {
  const src = logo || RETNER_LOGO;
  return (
    <svg viewBox="0 0 300 560" width="100%" style={{ maxWidth: 260, display: "block", margin: "0 auto" }} role="img" aria-label={`Phone showing a notification from ${storeName}`}>
      <defs>
        <linearGradient id="wz-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={accent} /><stop offset="1" stopColor="#a855f7" /></linearGradient>
        <clipPath id="wz-screen"><rect x="14" y="14" width="272" height="532" rx="34" /></clipPath>
        <clipPath id="wz-logo"><rect x="46" y="166" width="36" height="36" rx="9" /></clipPath>
      </defs>
      <rect x="2" y="2" width="296" height="556" rx="44" fill="#111827" />
      <rect x="14" y="14" width="272" height="532" rx="34" fill="url(#wz-bg)" />
      <g clipPath="url(#wz-screen)">
        <circle cx="240" cy="90" r="90" fill="#fff" fillOpacity=".08" />
        <circle cx="60" cy="480" r="110" fill="#fff" fillOpacity=".08" />
      </g>
      <rect x="110" y="26" width="80" height="22" rx="11" fill="#111827" />
      <text x="150" y="110" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontSize="44" fontWeight="600" fill="#fff">9:41</text>
      <text x="150" y="132" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontSize="12" fill="#fff" fillOpacity=".85">Friday, 27 November</text>
      {/* notification card */}
      <rect x="32" y="152" width="236" height="118" rx="18" fill="#fff" fillOpacity=".96" />
      <rect x="46" y="166" width="36" height="36" rx="9" fill="#eef2ff" />
      <image href={src} x="46" y="166" width="36" height="36" preserveAspectRatio="xMidYMid slice" clipPath="url(#wz-logo)" />
      <text x="92" y="180" fontFamily="Inter, system-ui, sans-serif" fontSize="11" fontWeight="600" fill="#111827">{clip(storeName, 22)}</text>
      <text x="252" y="180" textAnchor="end" fontFamily="Inter, system-ui, sans-serif" fontSize="10" fill="#6b7280">now</text>
      <text x="92" y="198" fontFamily="Inter, system-ui, sans-serif" fontSize="12.5" fontWeight="600" fill="#111827">{clip(title, 28)}</text>
      <text x="46" y="224" fontFamily="Inter, system-ui, sans-serif" fontSize="11.5" fill="#374151">{clip(body, 38)}</text>
      <text x="46" y="240" fontFamily="Inter, system-ui, sans-serif" fontSize="11.5" fill="#374151">{body && body.length > 38 ? clip(body.slice(37).trim(), 38) : ""}</text>
      <rect x="46" y="250" width="70" height="12" rx="6" fill="#eef2ff" />
      <text x="81" y="259" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontSize="8.5" fontWeight="600" fill={accent}>Shop now</text>
      {/* second, faded card */}
      <rect x="40" y="282" width="220" height="40" rx="14" fill="#fff" fillOpacity=".45" />
      <rect x="40" y="330" width="220" height="40" rx="14" fill="#fff" fillOpacity=".25" />
      <rect x="110" y="520" width="80" height="5" rx="2.5" fill="#fff" fillOpacity=".8" />
    </svg>
  );
}

// Mock of the theme editor's "App embeds" panel with the Retner switch on.
export function ThemeToggleMock() {
  const row = (y, label, on) => (
    <g key={label}>
      <rect x="18" y={y} width="264" height="34" rx="8" fill={on ? "#eef2ff" : "#fff"} stroke={on ? "#c7d2fe" : "#e5e7eb"} />
      <text x="32" y={y + 21} fontFamily="Inter, system-ui, sans-serif" fontSize="12" fontWeight={on ? 600 : 500} fill="#111827">{label}</text>
      <rect x="238" y={y + 8} width="32" height="18" rx="9" fill={on ? "#16a34a" : "#d1d5db"} />
      <circle cx={on ? 261 : 247} cy={y + 17} r="7" fill="#fff" />
    </g>
  );
  return (
    <svg viewBox="0 0 300 230" width="100%" style={{ maxWidth: 320, display: "block" }} role="img" aria-label="Theme editor app embeds with Retner SmartPush switched on">
      <rect x="1" y="1" width="298" height="228" rx="14" fill="#f9fafb" stroke="#e5e7eb" />
      <rect x="1" y="1" width="298" height="34" rx="14" fill="#111827" />
      <rect x="1" y="20" width="298" height="15" fill="#111827" />
      <circle cx="18" cy="18" r="4" fill="#f87171" /><circle cx="31" cy="18" r="4" fill="#fbbf24" /><circle cx="44" cy="18" r="4" fill="#34d399" />
      <text x="150" y="22" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontSize="11" fill="#e5e7eb">Theme editor · App embeds</text>
      <text x="18" y="58" fontFamily="Inter, system-ui, sans-serif" fontSize="11" fontWeight="600" fill="#6b7280" letterSpacing=".5">APP EMBEDS</text>
      {row(68, "Retner SmartPush", true)}
      {row(110, "Another app embed", false)}
      {row(152, "Chat widget", false)}
      <rect x="196" y="196" width="86" height="24" rx="6" fill="#111827" />
      <text x="239" y="212" textAnchor="middle" fontFamily="Inter, system-ui, sans-serif" fontSize="11" fontWeight="600" fill="#fff">Save</text>
      <path d="M150 196 l-14 0 a4 4 0 0 1 -4 -4 l0 -98" fill="none" stroke="#6366f1" strokeWidth="1.5" strokeDasharray="4 3" />
      <text x="26" y="212" fontFamily="Inter, system-ui, sans-serif" fontSize="10.5" fill="#4f46e5">1. switch on  →  2. Save</text>
    </svg>
  );
}

// Browser-window frame around a preview.
export function BrowserFrame({ url = "yourstore.com", children, height }) {
  return (
    <div style={{ border: "1px solid #e5e7eb", borderRadius: 14, overflow: "hidden", background: "#fff", boxShadow: "0 8px 30px rgba(17,24,39,.08)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: "#f3f4f6", borderBottom: "1px solid #e5e7eb" }}>
        <span style={{ width: 10, height: 10, borderRadius: 5, background: "#f87171" }} /><span style={{ width: 10, height: 10, borderRadius: 5, background: "#fbbf24" }} /><span style={{ width: 10, height: 10, borderRadius: 5, background: "#34d399" }} />
        <div style={{ flex: 1, marginLeft: 8, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 999, padding: "4px 12px", fontSize: 12, color: "#6b7280", fontFamily: "Inter, system-ui, sans-serif" }}>🔒 {url}</div>
      </div>
      <div style={{ position: "relative", minHeight: height || 220, background: "linear-gradient(180deg,#fafafa,#f3f4f6)" }}>
        {/* faint storefront skeleton */}
        <div style={{ position: "absolute", inset: 0, padding: 18, opacity: .55 }}>
          <div style={{ height: 14, width: "40%", background: "#e5e7eb", borderRadius: 7, marginBottom: 14 }} />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10 }}>
            {[0, 1, 2].map((i) => <div key={i} style={{ height: 90, background: "#e5e7eb", borderRadius: 10 }} />)}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

// Retner's own subscribe popup, as shoppers see it on the storefront.
export function RetnerPopupPreview({ storeName = "Your store", logo }) {
  return (
    <div style={{ position: "absolute", left: "50%", top: 22, transform: "translateX(-50%)", width: 320, background: "#fff", borderRadius: 14, boxShadow: "0 12px 40px rgba(17,24,39,.18)", padding: 16, fontFamily: "Inter, system-ui, sans-serif" }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <img src={logo || RETNER_LOGO} alt="" style={{ width: 44, height: 44, borderRadius: 11, objectFit: "cover", background: "#eef2ff" }} />
        <div>
          <div style={{ fontWeight: 600, fontSize: 14, color: "#111827" }}>{clip(storeName, 28)}</div>
          <div style={{ fontSize: 12, color: "#6b7280" }}>wants to send you updates</div>
        </div>
      </div>
      <div style={{ fontSize: 12.5, color: "#374151", margin: "12px 0" }}>Get notified about new drops, offers and your orders. No spam, unsubscribe any time.</div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <span style={{ padding: "7px 12px", borderRadius: 8, border: "1px solid #e5e7eb", fontSize: 12.5, color: "#374151" }}>Later</span>
        <span style={{ padding: "7px 14px", borderRadius: 8, background: "#111827", color: "#fff", fontSize: 12.5, fontWeight: 600 }}>Allow</span>
      </div>
    </div>
  );
}

// The browser's own permission prompt (what "direct prompt" shows instead).
export function BrowserPromptPreview({ domain = "yourstore.com" }) {
  return (
    <div style={{ position: "absolute", left: 18, top: 12, width: 300, background: "#fff", borderRadius: 10, boxShadow: "0 12px 40px rgba(17,24,39,.18)", padding: 14, fontFamily: "Inter, system-ui, sans-serif", border: "1px solid #e5e7eb" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: "#111827", marginBottom: 4 }}>{domain} wants to</div>
      <div style={{ fontSize: 12.5, color: "#374151", display: "flex", gap: 8, alignItems: "center" }}><span>🔔</span> Show notifications</div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
        <span style={{ padding: "6px 12px", borderRadius: 999, border: "1px solid #d1d5db", fontSize: 12.5, color: "#374151" }}>Block</span>
        <span style={{ padding: "6px 14px", borderRadius: 999, background: "#1a73e8", color: "#fff", fontSize: 12.5, fontWeight: 600 }}>Allow</span>
      </div>
    </div>
  );
}

// Three reasons to finish the setup, with Polaris icons.
export function ValueProps() {
  const items = [
    { icon: NotificationIcon, t: "Subscribers in one tap", d: "No email, no phone number. Shoppers say yes once and you can reach them on any device." },
    { icon: CartAbandonedIcon, t: "Carts come back on their own", d: "Welcome, cart recovery, browse abandonment and win-back run automatically." },
    { icon: ChartLineIcon, t: "Revenue you can see", d: "Every click is tracked; orders after a notification show up as push revenue." },
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
      {items.map((i) => (
        <Box key={i.t} background="bg-surface-secondary" padding="300" borderRadius="300">
          <BlockStack gap="150">
            <div style={{ width: 36, height: 36, borderRadius: 10, background: "#eef2ff", display: "flex", alignItems: "center", justifyContent: "center", color: "#4f46e5" }}><Icon source={i.icon} tone="inherit" /></div>
            <Text fontWeight="semibold">{i.t}</Text>
            <Text tone="subdued" variant="bodySm">{i.d}</Text>
          </BlockStack>
        </Box>
      ))}
    </div>
  );
}

export function SetupTime({ minutes = 3 }) {
  return (
    <InlineStack gap="150" blockAlign="center">
      <Icon source={ClockIcon} tone="subdued" />
      <Text tone="subdued" variant="bodySm">About {minutes} minutes · 4 short steps · you can change everything later in Settings</Text>
    </InlineStack>
  );
}

// Finish illustration: a big check with a few confetti pieces.
export function DoneArt() {
  const bits = [[20, 30, "#f59e0b"], [60, 12, "#6366f1"], [150, 18, "#10b981"], [200, 40, "#ec4899"], [40, 120, "#06b6d4"], [190, 118, "#f59e0b"], [110, 8, "#ec4899"]];
  return (
    <svg viewBox="0 0 220 150" width="220" height="150" role="img" aria-label="Setup complete">
      {bits.map(([x, y, c], i) => <rect key={i} x={x} y={y} width="10" height="16" rx="3" fill={c} transform={`rotate(${(i * 47) % 90} ${x + 5} ${y + 8})`} />)}
      <circle cx="110" cy="80" r="46" fill="#dcfce7" />
      <circle cx="110" cy="80" r="34" fill="#16a34a" />
      <path d="M94 81 l11 11 l22 -24" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
