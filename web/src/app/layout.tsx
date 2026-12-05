import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro } from "next/font/google";
import { ServiceWorkerRegistration } from "@/components/service-worker";
import "./globals.css";

// Only the weight of the first paint (700) is preloaded: ten preloaded files (5 weights x 2 subsets) held back the
// CSS and the app scripts on slow links. Next 16 gives both calls the same "Be Vietnam Pro" family, so --font-app
// keeps every weight; e2e/first-load.spec.ts fails if a Next upgrade names the family per call.
const appFont = Be_Vietnam_Pro({
  variable: "--font-app",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "800"],
  preload: false,
});
const appFontFirstPaint = Be_Vietnam_Pro({
  variable: "--font-app-first-paint",
  subsets: ["latin", "vietnamese"],
  weight: ["700"],
});

export const metadata: Metadata = {
  title: "Affiliate Report",
  description: "Báo cáo vận hành affiliate từ dữ liệu Excel đã xuất",
  applicationName: "Affiliate Report",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Affiliate Report",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // No CSS reads --font-app-first-paint; using the class keeps the 700 faces and their preload in the build.
    <html lang="vi" className={`${appFont.variable} ${appFontFirstPaint.variable}`}>
      <head>
        {/* Áp chế độ đã lưu trước khi vẽ, nếu không màn hình sẽ loé sáng rồi mới chuyển tối. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("tiktok-affiliate-theme");if(t==="dark"||t==="light")document.documentElement.setAttribute("data-theme",t)}catch(e){}`,
          }}
        />
      </head>
      <body>
        {children}
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
