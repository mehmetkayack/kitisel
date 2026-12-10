# Geliştirici rehberi: Kitisel'i sitenize bağlayın

Kitisel yazıları sizin sitenizde yayınlar. Her yazı önce sizin onayınıza düşer; onaylanmayan yazı sitenize hiçbir zaman gönderilmez. Onaylanan yazı planlanan gün, seçtiğiniz yayın şekliyle gönderilir: **Taslak olarak açılsın** (önerilir; son kontrolü kendi panelinizde yaparsınız) ya da **Planlanan tarihte yayınlansın**. Yayın şeklini **Ayarlar → Yayın şekli** bölümünden istediğiniz zaman değiştirebilirsiniz.

Bağlantıyı panelde **Ayarlar → Site bağlantısı** bölümünden kurarsınız. Aşağıda her platform için gereken bilgiler ve kendi yazılımıyla yapılmış siteler için webhook ayrıntıları var.

## Hangi yolu seçmeliyim?

- Siteniz **WordPress**, **Ghost**, **Shopify**, **Webflow** veya **Wix** ile yapıldıysa hazır bağlantıyı kullanın. Kod yazmanız gerekmez.
- Siteniz kendi yazılımınızla yapıldıysa (Laravel, Next.js, Django, özel PHP…) **webhook** kullanın: her yazıyı imzalı bir JSON isteğiyle sizin adresinize göndeririz.
- Bağlantı kurmadan da çalışabilirsiniz: onaylanan yazı "yayına hazır" bekler, HTML, Markdown veya ZIP olarak indirip kendiniz eklersiniz.

## WordPress

Yazı, kapak görseli öne çıkan görsel olacak şekilde eklenir. Mevcut blog yazılarınız da okunur: tekrar konu yazılmaz, güncelleme önerileri bu yazılar üzerinden hazırlanır.

1. WordPress panelinde **Kullanıcılar → Profil → Uygulama Şifreleri** bölümüne gidin.
2. "Kitisel" gibi bir ad yazıp **Yeni uygulama şifresi ekle**'ye tıklayın ve oluşan şifreyi kopyalayın.
3. Kitisel'de **WordPress**'i seçin; site adresini, WordPress kullanıcı adınızı ve uygulama şifresini girin.

Siteniz HTTPS ile açılıyorsa **Tek tıkla bağla** düğmesiyle WordPress'in kendi onay ekranından da bağlayabilirsiniz.

Dikkat:

- Kullanıcının en az **Editör** yetkisi olmalı.
- Uygulama şifreleri için site HTTPS kullanmalı. Bazı güvenlik eklentileri uygulama şifrelerini ya da REST API'yi (`/wp-json`) kapatır; bağlantı kurulamazsa önce bunları kontrol edin.
- Taslak seçiliyse yazı WordPress'te taslak olarak açılır; paneldeki bağlantı sizi doğrudan WordPress düzenleyicisine götürür.

## Ghost

1. Ghost Admin'de **Ayarlar → Integrations → Add custom integration** ile yeni bir entegrasyon oluşturun.
2. Oluşan **Admin API key** değerini kopyalayın (`24 karakter:64 karakter` biçiminde).
3. Kitisel'de **Ghost**'u seçin; site adresini ve Admin API anahtarını girin.

Yazı gövdesi tek bir HTML kartı olarak eklenir; böylece tablolar ve içindekiler bölümü kaybolmaz. Kapak, öne çıkan görsel olur.

## Shopify

Yazılar mağazanızın blogunda yayınlanır. Mağazada en az bir blog olmalı (**Online Store → Blog posts**).

1. [Shopify Dev Dashboard](https://dev.shopify.com/dashboard)'da bir uygulama oluşturun ve mağazanıza kurun.
2. Uygulamada şu izinleri açın: `write_content` (blog yazıları) ve `write_files` (görseller).
3. Kitisel'de **Shopify**'ı seçin; mağaza adresini (`magazam.myshopify.com`), **Client ID** ve **Client secret** değerlerini girin.

2026'dan önce oluşturulmuş bir özel uygulamanız varsa `shpat_` ile başlayan Admin API token'ını da kullanabilirsiniz.

## Webflow

Yazılar seçtiğiniz CMS koleksiyonuna eklenir. Her sitenin koleksiyon alanları farklı olduğu için alanları siz eşlersiniz.

1. Webflow'da **Site ayarları → Apps & Integrations → API access → Generate API token** ile bir token oluşturun. **CMS**, **Sites** ve **Assets** için okuma/yazma izni verin.
2. Kitisel'de **Webflow**'u seçin, token'ı girip **Koleksiyonları bul**'a basın.
3. Yazıların ekleneceği koleksiyonu seçin ve alanları eşleyin: yazı gövdesi bir **zengin metin** alanına gitmeli; özet, kapak, SEO başlığı ve SEO açıklaması isteğe bağlıdır. Başlık ve kısa adres her zaman `Name` ve `Slug` alanlarına yazılır.

Koleksiyondaki zorunlu alanların hepsi eşlenmeli. Koleksiyon alanlarını sonradan değiştirirseniz bağlantıyı yeniden kurun.

## Wix

Yazılar Wix Blog'da yayınlanır. Sitenizde Wix Blog kurulu olmalı.

1. Wix hesabınızda **API Keys** sayfasından yeni bir anahtar oluşturun; **Blog** ve **Media Manager** izinlerini verin.
2. Site kimliğini bulun: sitenizin panelindeyken adres çubuğunda `/dashboard/` sonrasındaki uzun kimlik.
3. Kitisel'de **Wix**'i seçin; API anahtarını ve site kimliğini girin.

Wix, yazının bir site üyesi adına yayınlanmasını istiyor: sitedeki ilk üyeyi yazar olarak kullanırız. Üye yoksa **Members Area**'yı kurup kendinizi üye olarak ekleyin.

## Webhook (özel site)

Kendi yazılımınızla yapılmış siteler yazıları webhook ile alır: yayın zamanı gelen yazı, belirlediğiniz adrese imzalı bir JSON isteğiyle gönderilir. Yazıyı veritabanınıza kaydetmek ve sitede göstermek sizin uygulamanızın işidir.

### Kurulum

1. Sitenizde **HTTPS** bir adres açın (örnek: `https://ornek.com/api/kitisel-webhook`). Adres `POST` isteği kabul etmeli ve oturum açma istememeli.
2. Kitisel'de **Webhook (özel site)**'yi seçin, adresi girip **Webhook'u bağla**'ya basın.
3. Ekranda bir kez gösterilen **imza anahtarını** kopyalayın. Anahtar bir daha gösterilmez; kaybederseniz bağlantıyı kaldırıp yeniden kurun.
4. Anahtarı sunucunuzda gizli bir ortam değişkenine kaydedin (örnek: `KITISEL_WEBHOOK_SECRET`) ve uygulamanızı yeniden başlatın.
5. Kitisel'de **Bağlantıyı test et**'e basın. Adresinize imzalı bir `ping` isteği gelir; **2xx** dönerseniz bağlantı doğrulanır ve durum **Bağlı** olur.

Bağlanırken de adresinize bir `ping` gönderilir. Anahtar o anda henüz sunucunuzda olmadığı için imza doğrulamanız **401** dönecektir: bu beklenen bir durumdur. Bağlantı yine kaydedilir, anahtar gösterilir ve durum **Test bekliyor** olur. Test başarılı olana kadar adresinize yazı gönderilmez; planlanan yazılar bekler ve doğrulamadan sonra gönderilir.

### İstek

Her istek `POST`, gövdesi JSON'dur.

| Başlık | Değer |
|---|---|
| `Content-Type` | `application/json` |
| `X-Upvine-Timestamp` | Gönderim zamanı, Unix saniye (örnek: `1792609346`) |
| `X-Upvine-Signature` | `sha256=` + HMAC-SHA256 imzası (hex) |

Bağlantı testinde gelen `ping` için sadece **2xx** dönmeniz yeterli:

```json
{ "event": "ping", "sentAt": "2026-10-21T12:00:00.000Z" }
```

Yazı gönderiminde gelen `article.publish`:

```json
{
  "event": "article.publish",
  "mode": "publish",
  "article": {
    "title": "Implant tedavisi ne kadar sürer?",
    "slug": "implant-tedavisi-ne-kadar-surer",
    "html": "<nav data-toc>…</nav><h2>…</h2><p>…</p>",
    "metaTitle": "Implant Tedavisi Ne Kadar Sürer? | Örnek Klinik",
    "metaDescription": "Implant tedavisinin aşamaları ve süresi…",
    "language": "tr",
    "schema": [
      { "@context": "https://schema.org", "@type": "Article", "headline": "…" },
      { "@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [] }
    ],
    "cover": {
      "fileName": "implant-tedavisi-ne-kadar-surer.webp",
      "mimeType": "image/webp",
      "alt": "Diş hekimi koltuğunda hasta",
      "base64": "UklGRi…"
    },
    "infographic": null
  }
}
```

| Alan | Açıklama |
|---|---|
| `mode` | `publish`: yazıyı yayında gösterin. `draft`: müşteri taslak seçti; yazıyı taslak kaydedin, yayına almayın. Her iki durumda da yazı onaylanmıştır. |
| `title` | Sayfa başlığı (H1). `html`'in içinde yoktur, kendiniz basın. |
| `slug` | Önerilen adres parçası (küçük harf, tire). Yazıyı tanımak için anahtar olarak da kullanın. |
| `html` | Temizlenmiş yazı gövdesi: içindekiler (`<nav data-toc>`), ara başlıklar, tablolar, SSS ve kaynaklar. Betik içermez. |
| `metaTitle`, `metaDescription` | `<title>` ve `<meta name="description">` için. |
| `language` | Yazının dili (ISO kodu, ör. `tr`, `en`). |
| `schema` | JSON-LD nesneleri. Her birini sayfada `<script type="application/ld+json">` içine yazın. |
| `cover` | Kapak görseli (`base64`, genelde WebP) ya da `null`. Kendi depolamanıza kaydedip yazının kapağı yapın. |
| `infographic` | Şu an her zaman `null`. Alan geriye uyumluluk için duruyor. |

### İmzayı doğrulama

İsteğin Kitisel'den geldiğinden ve değiştirilmediğinden emin olmak için her istekte doğrulayın:

1. `X-Upvine-Timestamp` değerini, bir nokta ve **ham gövdeyi** birleştirin: `{timestamp}.{body}`. JSON'u ayrıştırıp yeniden yazmayın; gelen baytları aynen kullanın.
2. Bunu imza anahtarınızla HMAC-SHA256 ile imzalayın, hex yazın ve başına `sha256=` ekleyin.
3. Sonucu `X-Upvine-Signature` ile sabit zamanlı karşılaştırın.
4. Zaman damgası 5 dakikadan eskiyse isteği reddedin (tekrar gönderme saldırısına karşı).

İmza tutmazsa **401** dönün.

Node.js (Express):

```js
import crypto from 'node:crypto';
import express from 'express';

const app = express();
const SECRET = process.env.KITISEL_WEBHOOK_SECRET;

// Ham gövde gerekli: express.json() değil express.raw()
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
    const post = savePost(payload.article); // slug'a göre ekle ya da güncelle
    return res.json({ id: post.id, url: `https://ornek.com/blog/${post.slug}` });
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
    $post = save_post($payload['article']); // slug'a göre ekle ya da güncelle
    header('Content-Type: application/json');
    echo json_encode(['id' => $post['id'], 'url' => 'https://ornek.com/blog/' . $post['slug']]);
    exit;
}
http_response_code(204);
```

### Yanıt

- **2xx**: başarılı; yazı panelde "Yayında" olur.
- İsteğe bağlı olarak `{"id": "…", "url": "https://…"}` döndürün: `url` panelde yazının linki olarak gösterilir.
- **401**, **403**, **404** ve diğer **4xx** yanıtları tekrar denenmez; panelde hata gösterilir. (Tek istisna: bağlanırken gelen ilk `ping`'e verilen 401/403; yukarıdaki kurulum adımlarına bakın.)
- **5xx**, zaman aşımı (30 saniye) veya bağlantı hatası geçici sayılır; istek artan aralıklarla **5 kez** tekrar denenir.

### Dikkat edilecekler

- **Tekrar gelen istek:** Tekrar denemelerde aynı yazı birden fazla gelebilir. Kaydı `slug`'a göre "varsa güncelle, yoksa ekle" şeklinde yapın.
- **Boyut:** Kapak görseli gövdede base64 olarak gelir. Sunucunuzun gövde sınırını en az 20 MB yapın.
- **Hız:** 30 saniye içinde yanıt verin; uzun işleri yanıttan sonra arka planda yapın.
- **İmza anahtarı:** Sadece sunucuda saklayın; tarayıcı koduna veya kod deposuna koymayın.

## Güvenlik

- Giriş bilgileriniz (uygulama şifresi, API anahtarları, token'lar) şifrelenmiş olarak saklanır ve tarayıcıya hiçbir zaman geri gönderilmez.
- Bağlantıyı kaldırdığınızda giriş bilgileri silinir. Sizin tarafınızda da (WordPress uygulama şifresi, Ghost entegrasyonu, API anahtarı) iptal edebilirsiniz.
- Kitisel sitenize sadece onayladığınız yazıları gönderir; mevcut bir yazıyı ancak siz bir güncelleme önerisini uyguladığınızda değiştirir ve bu değişikliği geri alabilirsiniz.

Sorunuz mu var? [İletişim](/contact) sayfasından bize yazın.
