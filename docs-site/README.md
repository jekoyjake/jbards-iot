# JBards IoT docs

The documentation site, written in React + TypeScript (Vite).

```powershell
npm install
npm run dev      # http://localhost:5173
npm run build    # writes ../jbards-iot/public/docs (served at jbards-iot.web.app/docs)
```

- Pages are in `src/sections/` (`guide.tsx` for users, `dev.tsx` for developers). Add a `Section` to the list and it shows up in the sidebar and search.
- Interactive pieces (pin playground, rule builder, widget gallery, module explorer, plan table) are in `src/components/interactive.tsx`.
