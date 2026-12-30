// @ts-check

// Identificadores públicos por natureza (ficam no código do PWA). A chave de API é restrita ao domínio do app e à Drive API.

/** Cliente OAuth do app (tipo "aplicativo da Web") no Google Cloud. */
export const GOOGLE_CLIENT_ID = "688440103570-u6ncjdnmr2r4eh7efioimq4khvhn45jl.apps.googleusercontent.com";

/** Chave de API usada só para ler arquivos públicos do Drive. */
export const GOOGLE_API_KEY = "AIzaSyCSfZYdMYulJkLQ9JtCj1PsWqEsv-FR1e0";

/** Escopo mínimo: só os arquivos que o próprio app criar. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
