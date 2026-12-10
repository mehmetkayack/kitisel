# Developer guide: connect Kitisel to your site

Kitisel publishes articles on your own site. Every article waits for your approval first; an unapproved article is never sent to your site. On its planned day, an approved article is sent the way you chose: **Create as a draft** (recommended; you do the final check in your own CMS) or **Publish on the planned date**. You can change this at any time under **Settings → Publishing**.

You set up the connection in the dashboard under **Settings → Site connection**. Below you will find what each platform needs, plus the webhook details for sites built with their own software.

## Which option should I choose?

- If your site runs on **WordPress**, **Ghost**, **Shopify**, **Webflow** or **Wix**, use the built-in connection. No code needed.
- If your site is custom-built (Laravel, Next.js, Django, plain PHP…), use the **webhook**: we send every article to your endpoint as a signed JSON request.
- You can also work without a connection: an approved article waits as "ready to publish" and you download it as HTML, Markdown or ZIP and add it yourself.

## WordPress

Articles are created with the cover image as the featured image. Your existing blog posts are read too: topics you already cover are not written again, and refresh suggestions are based on these posts.

1. In WordPress, go to **Users → Profile → Application Passwords**.
2. Enter a name such as "Kitisel", click **Add New Application Password** and copy the password.
3. In Kitisel, choose **WordPress** and enter your site address, your WordPress username and the application password.

If your site runs on HTTPS, you can also use **Connect with one click** to approve the connection on WordPress's own screen.

Keep in mind:

- The user needs at least the **Editor** role.
- Application passwords require HTTPS. Some security plugins disable application passwords or the REST API (`/wp-json`); check these first if the connection fails.
- With drafts selected, the article opens as a draft in WordPress, and the link in the dashboard takes you straight to the WordPress editor.

## Ghost

1. In Ghost Admin, go to **Settings → Integrations → Add custom integration**.
2. Copy the generated **Admin API key** (in the form `24 characters:64 characters`).
3. In Kitisel, choose **Ghost** and enter your site address and the Admin API key.

The article body is added as a single HTML card, so tables and the table of contents are kept intact. The cover becomes the feature image.

## Shopify

Articles are published to your store's blog. The store needs at least one blog (**Online Store → Blog posts**).

1. Create an app in the [Shopify Dev Dashboard](https://dev.shopify.com/dashboard) and install it on your store.
2. Enable these scopes in the app: `write_content` (blog articles) and `write_files` (images).
3. In Kitisel, choose **Shopify** and enter your store address (`mystore.myshopify.com`), the **Client ID** and the **Client secret**.

If you have a custom app created before 2026, you can also use its Admin API token starting with `shpat_`.

## Webflow

Articles are added to the CMS collection you choose. Collection fields differ from site to site, so you map them yourself.

1. In Webflow, go to **Site settings → Apps & Integrations → API access → Generate API token**. Grant read/write access for **CMS**, **Sites** and **Assets**.
2. In Kitisel, choose **Webflow**, enter the token and click **Find collections**.
3. Pick the collection for your articles and map the fields: the article body must go to a **rich text** field; summary, cover, SEO title and SEO description are optional. The title and slug always go to the `Name` and `Slug` fields.

All required fields of the collection must be mapped. If you change the collection's fields later, set up the connection again.

## Wix

Articles are published to Wix Blog. Wix Blog must be installed on your site.

1. In your Wix account, create a new key on the **API Keys** page and grant the **Blog** and **Media Manager** permissions.
2. Find your site ID: while in your site's dashboard, it is the long ID after `/dashboard/` in the address bar.
3. In Kitisel, choose **Wix** and enter the API key and the site ID.

Wix requires each post to be published on behalf of a site member: we use the first member as the author. If there are no members, set up the **Members Area** and add yourself as a member.

## Webhook (custom site)

Custom-built sites receive articles via webhook: when an article is due, we send a signed JSON request to the endpoint you specify. Saving the article to your database and showing it on your site is up to your application.

### Setup

1. Create an **HTTPS** endpoint on your site (for example `https://example.com/api/kitisel-webhook`). It must accept `POST` requests without requiring a login.
2. In Kitisel, choose **Webhook (custom website)**, enter the address and click **Connect webhook**.
3. Copy the **signing secret**, which is shown only once. It is never shown again; if you lose it, remove the connection and set it up again.
4. Store the secret in a secret environment variable on your server (for example `KITISEL_WEBHOOK_SECRET`) and restart your application.
5. In Kitisel, click **Test connection**. Your endpoint receives a signed `ping` request; once it returns **2xx**, the connection is verified and its status becomes **Connected**.

A `ping` is also sent when you connect. Since the secret is not on your server at that moment, your signature check will return **401**: this is expected. The connection is still saved, the secret is shown and the status becomes **Waiting for test**. No articles are sent to your endpoint until the test succeeds; scheduled articles wait and are sent after verification.

### Request

Every request is a `POST` with a JSON body.

| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `X-Upvine-Timestamp` | Time of sending, Unix seconds (for example `1792609346`) |
| `X-Upvine-Signature` | `sha256=` + HMAC-SHA256 signature (hex) |

For the `ping` sent by the connection test, returning **2xx** is enough:

```json
{ "event": "ping", "sentAt": "2026-10-21T12:00:00.000Z" }
```

An article arrives as `article.publish`:

```json
{
  "event": "article.publish",
  "mode": "publish",
  "article": {
    "title": "How long does dental implant treatment take?",
    "slug": "how-long-does-dental-implant-treatment-take",
    "html": "<nav data-toc>…</nav><h2>…</h2><p>…</p>",
    "metaTitle": "How Long Does Implant Treatment Take? | Example Clinic",
    "metaDescription": "The stages and duration of implant treatment…",
    "language": "en",
    "schema": [
      { "@context": "https://schema.org", "@type": "Article", "headline": "…" },
      { "@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [] }
    ],
    "cover": {
      "fileName": "how-long-does-dental-implant-treatment-take.webp",
      "mimeType": "image/webp",
      "alt": "Patient in a dentist's chair",
      "base64": "UklGRi…"
    },
    "infographic": null
  }
}
```

| Field | Description |
|---|---|
| `mode` | `publish`: show the article live. `draft`: the customer chose drafts; save the article as a draft and do not publish it. Either way, the article has been approved. |
| `title` | Page title (H1). It is not part of `html`; render it yourself. |
| `slug` | Suggested URL segment (lowercase, hyphens). Also use it as the key to identify the article. |
| `html` | Sanitized article body: table of contents (`<nav data-toc>`), subheadings, tables, FAQ and sources. Contains no scripts. |
| `metaTitle`, `metaDescription` | For `<title>` and `<meta name="description">`. |
| `language` | Article language (ISO code, e.g. `tr`, `en`). |
| `schema` | JSON-LD objects. Write each one into a `<script type="application/ld+json">` tag on the page. |
| `cover` | Cover image (`base64`, usually WebP) or `null`. Save it to your own storage and use it as the article cover. |
| `infographic` | Currently always `null`. The field is kept for backward compatibility. |

### Verifying the signature

Verify every request to make sure it came from Kitisel and was not modified:

1. Join the `X-Upvine-Timestamp` value, a dot and the **raw body**: `{timestamp}.{body}`. Do not parse and re-serialize the JSON; use the received bytes as they are.
2. Sign this with your secret using HMAC-SHA256, encode it as hex and prefix it with `sha256=`.
3. Compare the result with `X-Upvine-Signature` in constant time.
4. Reject the request if the timestamp is older than 5 minutes (against replay attacks).

If the signature does not match, return **401**.

Node.js (Express):

```js
import crypto from 'node:crypto';
import express from 'express';

const app = express();
const SECRET = process.env.KITISEL_WEBHOOK_SECRET;

// The raw body is required: express.raw(), not express.json()
app.post('/api/kitisel-webhook', express.raw({ type: 'application/json', limit: '20mb' }), (req, res) => {
  const ts = req.get('x-upvine-timestamp');
  const sig = req.get('x-upvine-signature') ?? '';
  const body = req.body.toString('utf8');
  const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(ts)) <= 300;
  const ok = fresh && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  if (!ok) return res.status(401).end();

  const payload = JSON.parse(body);
  if (payload.event === 'article.publish') {
    const post = savePost(payload.article); // insert or update by slug
    return res.json({ id: post.id, url: `https://example.com/blog/${post.slug}` });
  }
  res.status(204).end();
});
```

PHP:

```php
$secret = getenv('KITISEL_WEBHOOK_SECRET');
$body = file_get_contents('php://input');
$ts = $_SERVER['HTTP_X_UPVINE_TIMESTAMP'] ?? '';
$sig = $_SERVER['HTTP_X_UPVINE_SIGNATURE'] ?? '';
$expected = 'sha256=' . hash_hmac('sha256', $ts . '.' . $body, $secret);
if (abs(time() - (int) $ts) > 300 || !hash_equals($expected, $sig)) {
    http_response_code(401);
    exit;
}
$payload = json_decode($body, true);
if ($payload['event'] === 'article.publish') {
    $post = save_post($payload['article']); // insert or update by slug
    header('Content-Type: application/json');
    echo json_encode(['id' => $post['id'], 'url' => 'https://example.com/blog/' . $post['slug']]);
    exit;
}
http_response_code(204);
```

### Response

- **2xx**: success; the article shows as "Published" in the dashboard.
- Optionally return `{"id": "…", "url": "https://…"}`: the `url` is shown in the dashboard as the article's link.
- **401**, **403**, **404** and other **4xx** responses are not retried; the dashboard shows an error. (The only exception is a 401/403 to the first `ping` sent while connecting; see the setup steps above.)
- **5xx**, a timeout (30 seconds) or a connection error count as temporary; the request is retried **5 times** at increasing intervals.

### Things to keep in mind

- **Repeated requests:** With retries, the same article may arrive more than once. Save it as "update if it exists, insert otherwise" by `slug`.
- **Size:** The cover image comes base64-encoded in the body. Set your server's body limit to at least 20 MB.
- **Speed:** Respond within 30 seconds; do slow work in the background after responding.
- **Signing secret:** Keep it on the server only; never put it in browser code or a code repository.

## Security

- Your credentials (application passwords, API keys, tokens) are stored encrypted and are never sent back to the browser.
- Removing the connection deletes the credentials. You can also revoke them on your side (WordPress application password, Ghost integration, API key).
- Kitisel only sends articles you have approved to your site; it changes an existing post only when you apply a refresh suggestion, and you can undo that change.

Questions? Write to us on the [contact](/contact) page.
