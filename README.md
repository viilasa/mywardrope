# MyClothAI — AI Virtual Wardrobe

Photograph your clothes, and AI catalogues each piece and styles complete outfits from what you own.

**Stack:** Vite + React · Supabase (Auth, Postgres, Storage, Edge Functions) · OpenAI (vision + structured outputs)

## How it works

```
Phone camera / upload
   │  resized in the browser (1200px for storage, 512px for AI)
   ▼
Supabase Storage (private bucket "wardrobe/<user_id>/…")
   │
   ▼
Edge Function  analyze-item   ──► OpenAI vision → name, category, colors, pattern,
   │                                         material, style tags, seasons, formality
   ▼
Postgres  items  (row-level security: you only see your own)
   │
   ▼
Edge Function  generate-outfits ──► reads your items, OpenAI builds N complete outfits
                                     for occasion + weather + vibe (+ optional anchor piece)
   ▼
Save favourites → Postgres  outfits
```

The OpenAI key lives only as a Supabase secret. It is never shipped to the browser.

## Setup (about 10 minutes)

### 1. Supabase project
1. Create a project at <https://supabase.com>.
2. Go to **SQL Editor**, paste the contents of [`supabase/schema.sql`](supabase/schema.sql), and click **Run**.
   This creates the tables, RLS policies, and the private `wardrobe` storage bucket.
3. Optional, for faster testing: under **Authentication → Sign In / Providers → Email**, turn off
   "Confirm email" so you can sign in right after signing up.

### 2. Frontend env
```bash
cp .env.example .env
```
Fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Find them under **Project Settings → API**.
The anon key and the newer publishable key both work.

### 3. Deploy the Edge Functions (this is where your OpenAI key goes)
```bash
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF
npx supabase secrets set OPENAI_API_KEY=sk-...
# optional: choose another vision-capable model (default: gpt-4o-mini)
npx supabase secrets set OPENAI_MODEL=gpt-4o-mini
npx supabase functions deploy analyze-item
npx supabase functions deploy generate-outfits
```

### 4. Run
```bash
npm install
npm run dev
```
### On your phone
```bash
npm run dev:phone
```
This serves the app over **https** on your network (phone browsers only allow live camera access on secure pages).
Open the `https://192.168.x.x:5173` "Network" URL on your phone, using the same Wi-Fi as your computer.
The certificate is self-signed, so tap **Advanced → Proceed** once. Allow camera access when asked.

Tap the camera button to open the **in-app camera**. Every shot is saved to your closet straight away:
it's uploaded and AI-tagged in the background, so you can keep shooting. If live camera access isn't available,
the app falls back to your phone's own camera. To install it like an app, use **Share → Add to Home Screen** on iOS
or **⋮ → Install app** on Android.

To deploy, use Vercel or Netlify and add the two `VITE_` env vars. `vercel.json` and `public/_headers` set the
cross-origin isolation headers that let background removal use every CPU core. Without them it still works, just slower. A deployed site is https, so the camera works there without extra steps.

## Features
- **Snap or bulk-upload.** Each photo is resized, uploaded, AI-tagged, and saved. You can upload many at once.
- **Studio shots (on by default).** Each photo gets an e-commerce product look: the background is removed,
  colour cast and exposure are corrected, and the piece is centred on a white 4:5 backdrop with a soft shadow.
  It all runs on the device with a segmentation model (`@imgly/background-removal`), and nothing is AI-generated.
  The untouched original is kept as `<id>.jpg` next to `<id>.studio.jpg`, so any studio shot can be undone from the
  item editor, and older pieces can be converted there too. The first use downloads the model once
  (~40 MB on phones, ~80 MB on computers), and it's cached after that. Turn it off with the **Studio shots** switch.
- **Smart catalogue.** Filter by category, search by color, fabric, or style, and edit any AI tag.
  Add notes for the stylist, such as "runs small" or "only for work".
- **AI stylist.** Pick an occasion (or describe one), the weather, a vibe, and how many looks you want.
  Each outfit is complete (top + bottom or a one-piece, plus shoes, plus outerwear when it's cold).
  Each one comes with why it works, a styling tip, and its color story.
- **Style this piece.** Open any item and build every outfit around it.
- **Wardrobe gap.** The stylist suggests the one piece that would unlock the most new outfits.
- **Lookbook.** Save your favourite looks to the Saved tab.

## Licence note
`@imgly/background-removal` is licensed under the **AGPL-3.0**. Using it is fine while this project's source is public.
If you ever make the app closed-source, swap it out or buy a commercial licence from IMG.LY.

## Project layout
```
src/
  App.jsx                 auth gate + tabs
  hooks/useWardrobe.js    items CRUD, upload pipeline, signed image URLs
  lib/ai.js               calls the Edge Functions
  lib/image.js            client-side resize / orientation fix
  components/             Auth, Closet, ItemEditor, Stylist, Saved, OutfitBoard
supabase/
  schema.sql              tables, RLS, storage bucket + policies
  functions/analyze-item      photo → tags (OpenAI vision)
  functions/generate-outfits  wardrobe + brief → outfits
```

## Tips for good results
- Shoot each piece on its own against a plain background, laid flat or on a hanger.
- Edit the AI's tags if they're off. The stylist works from them.
