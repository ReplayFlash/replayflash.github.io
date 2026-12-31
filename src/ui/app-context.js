// @ts-check

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/triggers.js").TriggerController} TriggerController */

/**
 * Estado e serviços compartilhados entre as telas.
 * Eventos em `events` (CustomEvent): "settings-changed" (Settings), "replay-saved" (ReplaySummary), "replay-updated" (ReplaySummary: anotação salva ou removida; link do YouTube salvo, trocado ou removido; cópia local apagada), "plays-changed" (null: lance sem vídeo salvo ou excluído pelo editor ou pelas estatísticas),"replay-open-request" ({ id, returnHash? }: pede para a aba Replays abrir o player desse replay; returnHash é o hash da tela que pediu (ex.: "#/summary?day=..."), para o player voltar a ela ao fechar; com "list=1", a tela de estatísticas reabre a lista de lances de onde o vídeo foi aberto), "replay-tag-request" ({ id, returnHash? }: pede para a aba Replays abrir o editor de lance desse replay; ao fechar o editor, volta para returnHash se a tela de origem não for Replays), "trigger" (string: origem do disparo, ex.: "bubble" para a bolinha flutuante), "camera-state" ({ running, live }: running = câmera rodando ou iniciando; live = câmera de fato rodando, sem a subida),"capture-state" ({ capturing }: replay em captura, do flash até salvar), "publish-request" (LinkFilter | null: abre o diálogo "Links públicos"; com filtro de esporte, mostra o link com esse filtro ou abre o editor já com ele; null ou "tudo" abre a lista), "publish-changed" (null: algum link foi salvo, publicado, atualizado ou removido, ou a conta Google foi encerrada; a seção de Configurações atualiza o status), "sync-resume" (AuthAction "syncUpload" | "syncDownload": volta do login do Google para sincronizar; a seção de Sincronização roda a ação), "google-account-changed" (null: login do Google concluído com sucesso, ou conta trocada/encerrada; a seção Conta Google busca e mostra a conta).
 * @typedef {{
 *   getSettings(): Settings,
 *   updateSettings(patch: Partial<Settings>): Settings,
 *   triggers: TriggerController,
 *   events: EventTarget,
 *   showToast(text: string): void
 * }} AppContext
 */

export {};
