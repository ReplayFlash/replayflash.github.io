// @ts-check

/** @typedef {import("../core/settings.js").Settings} Settings */
/** @typedef {import("../core/triggers.js").TriggerController} TriggerController */

/**
 * Estado e serviços compartilhados entre as telas.
 * Eventos em `events` (CustomEvent): "settings-changed" (Settings), "replay-saved" (ReplaySummary), "replay-updated" (ReplaySummary: anotação salva ou removida; link do YouTube salvo, trocado ou removido; cópia local apagada), "plays-changed" (null: lance sem vídeo salvo ou excluído pelo editor ou pelo resumo),"replay-open-request" ({ id, returnHash? }: pede para a aba Replays abrir o player desse replay; returnHash é o hash da tela que pediu (ex.: "#/summary?day=..."), para o player voltar a ela ao fechar; com "list=1", o resumo reabre a lista de lances de onde o vídeo foi aberto), "replay-tag-request" ({ id, returnHash? }: pede para a aba Replays abrir o editor de lance desse replay; ao fechar o editor, volta para returnHash se a tela de origem não for Replays), "trigger" (string: origem do disparo, ex.: "bubble" para a bolinha flutuante), "camera-state" ({ running, live }: running = câmera rodando ou iniciando; live = câmera de fato rodando, sem a subida),"capture-state" ({ capturing }: replay em captura, do flash até salvar), "publish-request" (null: abre o diálogo "Link público" para publicar ou gerenciar o link do resumo; pedido vindo do Resumo ou das Configurações), "publish-changed" (null: o link foi publicado, atualizado ou desativado, ou a conta Google foi encerrada; a seção de Configurações atualiza o status).
 * @typedef {{
 *   getSettings(): Settings,
 *   updateSettings(patch: Partial<Settings>): Settings,
 *   triggers: TriggerController,
 *   events: EventTarget,
 *   showToast(text: string): void
 * }} AppContext
 */

export {};
