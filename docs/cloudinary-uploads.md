# Cloudinary uploads: each user gets a folder only they can manage

This guide sets up image uploads for TURFifa (avatars, venue photos, club emblems, and any kind you add later) so that:

- each user's files land in **their own folder**,
- **nobody else** can upload into it, delete from it, or point their profile at it,
- the Cloudinary **API secret never reaches the browser** (PRD §1.4),
- adding a new kind of upload later means adding **one entry** to a list.

Parts 1–3 can be done today. Parts 4–6 are code to paste into the API when `apps/api` exists.

---

## Part 1 — How it works

### 1.1 Why an "unsigned" preset is not enough

Cloudinary doesn't know about your users. It only knows your account. An **unsigned** upload preset is a public name: anyone who finds it in your JavaScript can upload anything, into any folder the preset allows, as many times as they like.

So **your server** has to do the guarding, and Cloudinary has to trust only what your server approved. A **signed** preset does exactly that:

1. The server writes down the upload settings (which folder, which tags, what time).
2. It "signs" them: it mixes them with the API secret into a code (the **signature**).
3. The browser sends the file plus those settings plus the signature to Cloudinary.
4. Cloudinary recomputes the signature. If the browser changed **anything**, even one letter of the folder, the codes don't match and the upload is rejected.

The browser never sees the secret, so it can't make its own signatures.

### 1.2 The full flow

```
 Browser                         Your API (has the secret)               Cloudinary
 ───────                         ─────────────────────────               ──────────
 1. POST /api/uploads/signature ─►  check JWT: who is this?
    { purpose: "avatar" }           check: may they upload this kind?
                                    folder = turfifa/users/42/avatar
                                    sign { folder, tags, timestamp, … }
                                ◄── { signature, timestamp, folder, … }

 2. POST file + signed fields ─────────────────────────────────────────► checks signature
                                                                         stores the file
    ◄───────────────────────────────────────────────────────────────────── { public_id, … }

 3. PATCH /api/users/me ────────►  public_id starts with turfifa/users/42/ ?
    { avatarPublicId }              yes → save it, delete the old avatar
                                    no  → 403
```

| Who | Can do | Can't do |
|---|---|---|
| Browser | Upload **one file** into the folder the server picked, within one hour | Pick another folder, sign anything, delete anything |
| Your API | Sign, delete, save public IDs, all after checking who's asking | — |
| Cloudinary | Store and serve images, reject bad signatures | Know which TURFifa user is which |

> The file goes straight from the browser to Cloudinary. It never passes through your server, which keeps the server fast and cheap (PRD §11, Uploads).

---

## Part 2 — Create the upload preset (Cloudinary console)

Your cloud name is **`sadik-store`**. That environment also holds the store's 139 photos, so everything for TURFifa lives under a `turfifa/` folder to keep the two apart.

1. Log in to [console.cloudinary.com](https://console.cloudinary.com).
2. Click ⚙️ **Settings** (bottom left) → **Upload** → **Upload presets** → **Add upload preset**. The console layout changes now and then; the names below stay the same.
3. Fill in:

| Setting | Value | Why |
|---|---|---|
| **Upload preset name** | `turfifa_user_upload` | The server refers to it by this name |
| **Signing mode** | **Signed** | The whole design depends on this |
| **Asset folder** | *(leave empty)* | The server picks the folder per user, per request |
| **Use the filename…** | Off | Users' file names (`IMG_2041.jpg`) are meaningless and may contain personal info |
| **Unique filename** | On | Random, collision-free IDs |
| **Overwrite** | Off | To replace an image you upload a new one and the server deletes the old one (Part 4.4) |
| **Allowed formats** | `jpg, jpeg, png, webp, avif, heic` | Images only; anything else is rejected |
| **Incoming transformation** | `c_limit,w_2000,h_2000,q_auto` | Shrinks huge phone photos **before** storing them, saving free-plan storage |

If you see a **Disallow public ID** option (under upload control), turn it on. It's extra protection; the signature already stops the browser from choosing an ID.

4. Click **Save**.

5. Go to ⚙️ **Settings** → **API Keys** and note the **API Key** and **API Secret**. The secret is a password: it goes **only** in the server's environment variables (Part 4.1), never in `apps/web`, never in Git.

✅ **Check:** the preset list shows `turfifa_user_upload` with mode **Signed**.

---

## Part 3 — Folder layout and the purpose list

### 3.1 Folder layout

Every file a user uploads lives under their own prefix:

```
turfifa/
└── users/
    └── <userId>/
        ├── avatar/                     ← profile picture
        ├── venues/<venueId>/           ← photos of a venue they manage
        └── clubs/<clubId>/             ← emblem of a club they own
```

Ownership check = **"does the public ID start with `turfifa/users/<my id>/`?"** One string comparison works for every kind of upload, including ones you haven't thought of yet.

> **Trade-off:** a venue's or club's images sit in the folder of the user who uploaded them. If ownership of a venue or club ever changes hands, the old images stay in the previous owner's folder. They still display fine; the new owner just replaces them over time. If transfers become common, add a second rule later ("or the user owns the venue in the path").

### 3.2 The purpose list: one entry per kind of upload

The browser never sends a folder. It sends a **purpose** (`"avatar"`, `"venue_photo"`…) and, when needed, a **target ID** (which venue, which club). The server looks the purpose up in one list:

```ts
// One entry per kind of upload. Adding a new kind = adding one entry here
// and one value to the Zod enum below. Nothing else changes.
export const UPLOAD_PURPOSES = {
  avatar: {
    needsTarget: false,
    folder: (userId: string) => `turfifa/users/${userId}/avatar`,
    canUpload: async () => true, // any logged-in user has an avatar
    maxFiles: 1,                 // a new one replaces the old one
  },
  venue_photo: {
    needsTarget: true,
    folder: (userId: string, venueId: string) => `turfifa/users/${userId}/venues/${venueId}`,
    canUpload: (user: AuthUser, venueId: string) => isVenueOwner(user.id, venueId),
    maxFiles: 10,
  },
  club_emblem: {
    needsTarget: true,
    folder: (userId: string, clubId: string) => `turfifa/users/${userId}/clubs/${clubId}`,
    canUpload: (user: AuthUser, clubId: string) => isClubOwner(user.id, clubId),
    maxFiles: 1,
  },
} satisfies Record<UploadPurpose, UploadPurposeConfig>;
// UploadPurpose comes from packages/contracts (below); UploadPurposeConfig is
// just the shape of one entry: { needsTarget, folder, canUpload, maxFiles }.
```

`isVenueOwner` and `isClubOwner` are small database queries you'll write in the API. `maxFiles` is checked against what's already saved in the database before signing.

The browser and the server share the list of valid purposes through `packages/contracts`:

```ts
// packages/contracts/src/uploads.ts  (create when you build this)
import { z } from "zod";

export const uploadPurposeSchema = z.enum(["avatar", "venue_photo", "club_emblem"]);

export const uploadSignatureInputSchema = z.object({
  purpose: uploadPurposeSchema,
  targetId: z.uuid().optional(), // venueId or clubId when the purpose needs one
});

export type UploadPurpose = z.infer<typeof uploadPurposeSchema>;
export type UploadSignatureInput = z.infer<typeof uploadSignatureInputSchema>;

export interface UploadSignature {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  // Exactly the fields that were signed. The browser must send these unchanged.
  params: {
    upload_preset: string;
    folder: string;
    tags: string;
    context: string;
    timestamp: number;
  };
}
```

### 3.3 Tags and context: labels for later

Each upload also gets labels, signed by the server so they can't be faked:

| Field | Value | Used for |
|---|---|---|
| `tags` | `turfifa,user_42,purpose_avatar` | Finding or bulk-deleting files (for example, all of a deleted user's files) |
| `context` | `owner=42\|purpose=avatar` | Seeing who uploaded a file when you look at it in the console |

---

## Part 4 — Server code (paste into the API later)

The snippets are plain TypeScript. They work in NestJS (put them in an `UploadsService` and call it from a controller with your `JwtAuthGuard`) or in Express.

### 4.1 Environment variables (server only)

```bash
# apps/api/.env   (never commit; never prefix with NEXT_PUBLIC_)
CLOUDINARY_CLOUD_NAME=sadik-store
CLOUDINARY_API_KEY=123456789012345
CLOUDINARY_API_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxx
CLOUDINARY_UPLOAD_PRESET=turfifa_user_upload
```

```bash
pnpm --filter <api-package-name> add cloudinary
```

```ts
// uploads/cloudinary.ts
import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

export { cloudinary };
```

### 4.2 `POST /api/uploads/signature`

```ts
// uploads/uploads.service.ts
import { cloudinary } from "./cloudinary.js";
import { UPLOAD_PURPOSES } from "./purposes.js";
import type { UploadSignature, UploadSignatureInput } from "@turfyfa/contracts";

export async function createUploadSignature(
  user: AuthUser, // from the JWT guard; never from the request body
  input: UploadSignatureInput, // already validated with uploadSignatureInputSchema
): Promise<UploadSignature> {
  const purpose = UPLOAD_PURPOSES[input.purpose];

  if (purpose.needsTarget && !input.targetId) {
    throw new BadRequestError("targetId is required for this upload");
  }
  if (!(await purpose.canUpload(user, input.targetId!))) {
    throw new ForbiddenError("You can't upload here");
  }

  const timestamp = Math.round(Date.now() / 1000); // seconds, not milliseconds
  const params = {
    upload_preset: process.env.CLOUDINARY_UPLOAD_PRESET!,
    folder: purpose.folder(user.id, input.targetId!),
    tags: `turfifa,user_${user.id},purpose_${input.purpose}`,
    context: `owner=${user.id}|purpose=${input.purpose}`,
    timestamp,
  };

  const signature = cloudinary.utils.api_sign_request(
    params,
    process.env.CLOUDINARY_API_SECRET!,
  );

  return {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME!,
    apiKey: process.env.CLOUDINARY_API_KEY!, // the key is public; only the secret is private
    timestamp,
    signature,
    params,
  };
}
```

Things to notice:

- `user.id` comes from the **verified JWT**, never from what the browser sends. That's what makes the folder "theirs".
- Cloudinary accepts a signature for **one hour** after `timestamp`. After that the browser asks for a new one.
- Rate-limit this endpoint (for example 30 per user per hour) so nobody can fill your free storage.

### 4.3 The ownership check

```ts
// uploads/ownership.ts
export function ownsPublicId(user: AuthUser, publicId: string): boolean {
  if (user.role === "admin") return true; // moderators can remove anything (PRD admin auditing)
  return publicId.startsWith(`turfifa/users/${user.id}/`);
}
```

Use it **everywhere** a public ID comes in from the browser: when saving it to a profile, venue or club, and when deleting.

Why the prefix is enough: a file can only end up in `turfifa/users/42/…` through a signature your server made for user 42. Optionally, to also catch IDs that don't exist, call `cloudinary.api.resource(publicId)` before saving and reject on "not found".

### 4.4 Saving, replacing and deleting

**Saving** (example: avatar):

```ts
// PATCH /api/users/me  { avatarPublicId }
if (!ownsPublicId(user, body.avatarPublicId)
    || !body.avatarPublicId.startsWith(`turfifa/users/${user.id}/avatar/`)) {
  throw new ForbiddenError();
}
const old = currentUser.avatarPublicId;
await db.update(users).set({ avatarPublicId: body.avatarPublicId }).where(eq(users.id, user.id));
if (old) await cloudinary.uploader.destroy(old, { invalidate: true }); // after saving, never before
```

Delete the old file **after** the new one is saved. If the save fails, the user still has their old avatar.

**Deleting** (example: one venue photo):

```ts
// DELETE /api/uploads  { publicId }
export async function deleteUpload(user: AuthUser, publicId: string) {
  if (!ownsPublicId(user, publicId)) throw new ForbiddenError();
  await removePublicIdFromDb(publicId); // e.g. drop it from venues.imagePublicIds
  await cloudinary.uploader.destroy(publicId, { invalidate: true });
}
```

`invalidate: true` tells Cloudinary's CDN to forget cached copies, so the deleted image stops showing within minutes.

---

## Part 5 — Browser code (`apps/web`)

### 5.1 The upload helper

```ts
// apps/web/src/lib/upload-image.ts  (create when you build this)
"use client";

import { apiClient } from "@/lib/api-client";
import type { UploadPurpose, UploadSignature } from "@turfyfa/contracts";

export async function uploadImage(
  file: File,
  purpose: UploadPurpose,
  targetId?: string,
): Promise<string> {
  // 1. Ask our API for permission (sends the JWT automatically).
  const res = await apiClient.post<UploadSignature>("/api/uploads/signature", { purpose, targetId });
  if (!res.success || !res.data) throw new Error(res.message);
  const sig = res.data;

  // 2. Send the file plus EXACTLY the signed fields to Cloudinary.
  const form = new FormData();
  form.append("file", file);
  form.append("api_key", sig.apiKey);
  form.append("signature", sig.signature);
  for (const [key, value] of Object.entries(sig.params)) {
    form.append(key, String(value));
  }

  const upload = await fetch(
    `https://api.cloudinary.com/v1_1/${sig.cloudName}/image/upload`,
    { method: "POST", body: form },
  );
  const json = await upload.json();
  if (!upload.ok) throw new Error(json.error?.message ?? "Upload failed");

  // 3. Return the public ID; the caller saves it through our API.
  return json.public_id as string; // e.g. "turfifa/users/42/avatar/x8k2mqzv1a"
}
```

Don't add any field that wasn't signed (except `file`, `api_key` and `signature`). An extra field causes "Invalid Signature".

### 5.2 Using it: an avatar picker

```tsx
"use client";

import Image from "next/image";
import { useState } from "react";
import { apiClient } from "@/lib/api-client";
import { uploadImage } from "@/lib/upload-image";

export function AvatarPicker({ initial }: { initial: string | null }) {
  const [publicId, setPublicId] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) return alert("Max 10 MB");

    setBusy(true);
    try {
      const id = await uploadImage(file, "avatar");
      await apiClient.patch("/api/users/me", { avatarPublicId: id }); // server re-checks ownership
      setPublicId(id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <label>
      {publicId && <Image src={publicId} alt="Your avatar" width={96} height={96} />}
      <input type="file" accept="image/*" onChange={onChange} disabled={busy} hidden />
      {busy ? "Uploading…" : "Change photo"}
    </label>
  );
}
```

`<Image src={publicId}>` goes through [cloudinary-loader.ts](../apps/web/src/lib/cloudinary-loader.ts), which builds the resized Cloudinary URL. That's why the database should store **public IDs** (Part 6).

For a venue photo it's the same call with a target: `uploadImage(file, "venue_photo", venueId)`.

> **Upload progress bar (optional):** `fetch` can't report upload progress. If you want a percentage, send the same `FormData` with `XMLHttpRequest` and listen to `xhr.upload.onprogress`.

---

## Part 6 — Database: store public IDs, not URLs

The PRD schema currently has `users.avatarUrl` and `venues.imageUrls` (full URLs). This guide recommends storing **public IDs** instead:

| Now (PRD) | Recommended | Why |
|---|---|---|
| `avatarUrl: text()` | `avatarPublicId: text()` | `<Image src>` and the loader expect a public ID |
| `imageUrls: text().array()` | `imagePublicIds: text().array()` | The ownership check (Part 4.3) works on IDs |
| — | `emblemPublicId: text()` on clubs | Same pattern for club emblems |

A full URL also bakes in the size and the cloud name. A public ID lets the loader pick the right size for each screen and survives a move to another Cloudinary account.

This is a **PRD change**: decide on it and update the schema section yourself. This guide doesn't edit the PRD.

---

## Part 7 — Common mistakes and a test

### 7.1 Common mistakes

| Symptom or mistake | Cause | Fix |
|---|---|---|
| `Invalid Signature` | The browser sent a field that wasn't signed, or a value differs (even `"123"` vs `123` in another field) | Send `sig.params` exactly as returned, plus only `file`, `api_key`, `signature` |
| `Invalid Signature` after an hour | The signature expired | Ask for a new signature right before each upload |
| `Stale request` | Server clock is wrong, or `timestamp` is in milliseconds | Use `Math.round(Date.now() / 1000)` |
| Secret visible in the browser | Put in `NEXT_PUBLIC_…` or in `apps/web` | Secret lives only in the API's environment |
| Users can delete each other's images | Deleting from the browser, or skipping `ownsPublicId` | Delete only through the API, always check the prefix |
| Images in Cloudinary that nothing uses ("orphans") | User uploaded, then closed the tab before the save step | Run a weekly job: list files tagged `turfifa` older than a day and not found in the database, then delete them |
| `public_id` doesn't start with the folder | Your environment uses Cloudinary's newer "dynamic folders" mode | Also sign `public_id_prefix` with the same value as `folder` |

### 7.2 Test it before the API exists

You can prove the setup works with a throwaway script. Run it **in the scratch folder of your choice, not in the repo**, and don't commit it.

```bash
mkdir cld-test && cd cld-test && npm init -y && npm i cloudinary
```

```js
// sign.mjs  — pretends to be the server for user "test-user"
import { v2 as cloudinary } from "cloudinary";

const secret = process.env.CLOUDINARY_API_SECRET;
const params = {
  upload_preset: "turfifa_user_upload",
  folder: "turfifa/users/test-user/avatar",
  tags: "turfifa,user_test-user,purpose_avatar",
  context: "owner=test-user|purpose=avatar",
  timestamp: Math.round(Date.now() / 1000),
};
console.log(JSON.stringify({ ...params, signature: cloudinary.utils.api_sign_request(params, secret) }, null, 2));
```

```bash
CLOUDINARY_API_SECRET=your-secret node sign.mjs
```

Then upload any image, pasting the values it printed:

```bash
curl https://api.cloudinary.com/v1_1/sadik-store/image/upload \
  --form-string "upload_preset=turfifa_user_upload" \
  --form-string "folder=turfifa/users/test-user/avatar" \
  --form-string "tags=turfifa,user_test-user,purpose_avatar" \
  --form-string "context=owner=test-user|purpose=avatar" \
  --form-string "timestamp=<timestamp>" \
  --form-string "signature=<signature>" \
  --form-string "api_key=<your API key>" \
  -F "file=@photo.jpg"
```

✅ **Check 1:** the response contains `"public_id": "turfifa/users/test-user/avatar/…"`, and the image shows up in the console under that folder.

✅ **Check 2 (the important one):** run the same `curl` again but change the folder to `turfifa/users/someone-else/avatar`. Cloudinary must answer **`Invalid Signature`**. That's the proof that a user can't write into someone else's folder.

Clean up afterwards: delete `turfifa/users/test-user` in the console's Media Library, and delete the `cld-test` folder.
