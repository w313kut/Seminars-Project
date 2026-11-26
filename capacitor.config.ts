import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'iq.edu.uowasit.seminars',
  appName: 'Seminars',
  webDir: 'dist',
  server: { androidScheme: 'https' },
  android: { allowMixedContent: false },
  plugins: {
    StatusBar: { style: 'LIGHT', backgroundColor: '#2448a8', overlaysWebView: false }
  }
};

export default config;
