# Step 4 Learning Questions (Answer Yourself — Do Not Fill In Here)

1. After adding `manualChunks` in `vite.config.js`, our main entry chunk fell from `112.03 kB` gzip to `11.16 kB` gzip, while total combined initial JS stayed around `116.16 kB` gzip. Why does vendor chunk splitting still help repeat visitors, and why isn't it the same as removing bytes from total download size?
2. Why did we wrap every `<Route>` in `withBoundary(...)` inside `App.jsx` instead of relying only on the single top-level `<ErrorBoundary>`?
3. Why did `a11yAndSeo.test.jsx` disable `color-contrast` inside jsdom, and where must real contrast checks run instead?
4. How does `scripts/prerender.mjs` help search engines and WhatsApp/LinkedIn link previews for a React SPA without rewriting the app into Next.js or React Router SSR?
5. Why should `Donate.jsx` live in a thin UI component that calls `useDonateFlow()` instead of keeping 220 lines of Razorpay/OTP state and handlers inside the JSX file?
