import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react' // <-- ИСПРАВЛЕНО (plugin-react вместо react-plugin)
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
})
