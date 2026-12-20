import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { app } from "./api/index";

const PORT = Number(process.env.PORT || 3101);

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    // Deliver crawlable localized HTML for the international wholesale landing page.
    app.get(/^\/(en\/|ar\/)?international-wholesale\/?$/, (req, res, next) => {
      try {
        const indexFile = path.join(distPath, "index.html");
        if (!fs.existsSync(indexFile)) return next();
        const html = fs.readFileSync(indexFile, "utf8");
        const locale: "tr" | "en" | "ar" = req.path.startsWith("/ar") ? "ar" : req.path.startsWith("/en") ? "en" : "tr";
        const content = {
          tr: { title: "Türkiye’den kadın deri terlik ve sandalet tedariki.", desc: "Manisa, Türkiye’den kadın hakiki deri terlik ve sandalet koleksiyonları. Uluslararası toptan satış için İrem Comfort ile iletişime geçin.", body: "İrem Comfort, Manisa Ayakkabıcılar Sitesi’nde kadın deri terlik ve sandalet koleksiyonları sunan bir markadır. Toptan alıcılar model, renk, numara ve sipariş kapsamını doğrudan ekiple netleştirebilir. Uluslararası gönderim koşulları teklif aşamasında doğrulanır." },
          en: { title: "Women’s leather slippers and sandals, sourced from Türkiye.", desc: "Women’s genuine leather slippers and sandals from Manisa, Türkiye. Contact İrem Comfort for international wholesale inquiries.", body: "İrem Comfort is a Manisa-based brand offering women's leather slippers and sandal collections. International retailers can discuss models, colours, sizes and order requirements directly with the team. Shipping availability and delivery terms are confirmed at quotation stage." },
          ar: { title: "نعال وصنادل نسائية من الجلد من تركيا.", desc: "مجموعات نعال وصنادل نسائية من الجلد الطبيعي من مانيسا، تركيا. تواصلوا مع إيريم كومفورت لاستفسارات البيع بالجملة الدولي.", body: "إيريم كومفورت علامة تجارية مقرها مانيسا وتقدم مجموعات من النعال والصنادل النسائية الجلدية. يمكن للمشترين بالجملة مناقشة الموديلات والألوان والمقاسات ومتطلبات الطلب مباشرة مع الفريق. يتم تأكيد الشحن وشروط التسليم عند تقديم عرض السعر." }
        }[locale];
        const canonical = "https://www.iremcomfort.com/" + (locale === "tr" ? "" : locale + "/") + "international-wholesale";
        const jsonLd = { "@context": "https://schema.org", "@graph": [
          { "@type": ["Organization", "LocalBusiness", "ShoeStore"], "@id": "https://www.iremcomfort.com/#organization", "name": "İrem Comfort", "url": "https://www.iremcomfort.com/", "telephone": "+905330297125", "email": "info@iremcomfort.com", "address": { "@type": "PostalAddress", "streetAddress": "Güzelyurt Mahallesi 5757. Sokak No:21/A, Manisa Ayakkabıcılar Sitesi", "addressLocality": "Yunusemre", "addressRegion": "Manisa", "postalCode": "45030", "addressCountry": "TR" }, "sameAs": ["https://www.instagram.com/irem.comfort", "https://wa.me/905378165061"] },
          { "@type": "WebPage", "name": content.title, "description": content.desc, "url": canonical, "inLanguage": locale },
          { "@type": "FAQPage", "mainEntity": [{ "@type": "Question", "name": locale === "ar" ? "كيف أطلب بالجملة؟" : locale === "en" ? "How do I request a wholesale quotation?" : "Toptan teklif nasıl istenir?", "acceptedAnswer": { "@type": "Answer", "text": content.body } }] }
        ] };
        const seoHead = `<title>${content.title} | İrem Comfort</title><meta name="description" content="${content.desc.replace(/"/g, "&quot;")}"><link rel="canonical" href="${canonical}"><link rel="alternate" hreflang="tr-TR" href="https://www.iremcomfort.com/international-wholesale"><link rel="alternate" hreflang="en" href="https://www.iremcomfort.com/en/international-wholesale"><link rel="alternate" hreflang="ar" href="https://www.iremcomfort.com/ar/international-wholesale"><script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`;
        const crawlable = `<main lang="${locale}" dir="${locale === "ar" ? "rtl" : "ltr"}"><h1>${content.title}</h1><p>${content.body}</p><h2>İrem Comfort</h2><p>${content.desc}</p><a href="https://wa.me/905378165061">${locale === "ar" ? "تواصل عبر واتساب" : locale === "en" ? "Contact us on WhatsApp" : "WhatsApp ile iletişim"}</a></main>`;
        const output = html.replace("</head>", seoHead + "</head>").replace('<div id="root"></div>', '<div id="root">' + crawlable + '</div>').replace('<html lang="tr"', '<html lang="' + locale + '"');
        res.setHeader("Cache-Control", "public, max-age=300");
        res.type("html").send(output);
      } catch (error) { next(error); }
    });
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL && !process.env.VERCEL_ENV) {
  startServer();
}

export default app;
