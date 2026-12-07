# Retner SmartPush on Hydrogen

Files in this folder (copy them into your Hydrogen project):

| File | Copy to | Required |
|---|---|---|
| `RetnerSmartPush.jsx` | `app/components/RetnerSmartPush.jsx` | yes |
| `retner-sw[.]js.jsx` | `app/routes/retner-sw[.]js.jsx` | yes |
| `root.example.jsx` | shows the 3 lines to add to `app/root.jsx` | reference |
| `apps.push.withdraw.jsx` | `app/routes/apps.push.withdraw.jsx` | optional |

Full guide: https://retner-smart-push.vercel.app/docs/retner-hydrogen-guide.pdf

Plain HTML / any other framework: just add
`<script src="https://retner-smart-push.vercel.app/retner-embed.js" data-key="rsk_…" defer></script>`
and serve https://retner-smart-push.vercel.app/sw.js from your own domain at `/retner-sw.js`.
