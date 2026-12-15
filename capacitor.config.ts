import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.joischools.lms',
  appName: 'JOIS LMS',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false
  },
  android: {
    backgroundColor: '#1e3a8a',
    allowMixedContent: false
  }
};

export default config;
