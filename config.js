// Vaulty configuration. Nothing secret lives here: the Client ID is a public
// identifier for your own Microsoft app registration (see SETUP.md).
export const CONFIG = {
  appName: 'Vaulty',
  // Paste your Microsoft "Application (client) ID" here, or enter it in the app on first launch.
  clientId: 'bc893f29-81bb-410b-96a0-4a58a8756f8d',
  // Personal Microsoft accounts (outlook.com / hotmail / live)
  authority: 'https://login.microsoftonline.com/consumers',
  // Owner: may READ your whole OneDrive, but may only WRITE inside OneDrive/Apps/Vaulty.
  ownerScopes: 'openid profile offline_access User.Read Files.Read Files.ReadWrite.AppFolder',
  // Family member using a shared vault (e.g. wife on her own Microsoft account)
  memberScopes: 'openid profile offline_access User.Read Files.ReadWrite.All',
  defaultSourceFolder: 'Documents/Documents/01 PERSONAL DOCUMENTS',
  geminiModel: 'gemini-flash-latest',
};
