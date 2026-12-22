# Replay Flash

Replay de quadra no navegador. Aplicativo somente front-end, feito para usar a câmera do próprio celular ou tablet: o app mantém os últimos segundos de vídeo em memória e, ao acionar o botão, salva o trecho anterior (e posterior, se configurado) como replay. Os replays ficam no próprio aparelho e podem ser baixados ou compartilhados. Funciona offline depois de instalado.

**Acesse:** https://replayflash.github.io/

## Como usar

1. Abra o link no celular (ou tablet) e toque em **Iniciar câmera**.
2. Posicione o aparelho e deixe o buffer rodando.
3. Para salvar um replay, toque no **botão vermelho**. Também é possível acionar pelo teclado, por um controle (gamepad) ou pelo botão do fone, conforme configurado em **Configurações**.
4. Na aba **Replays** você baixa, compartilha ou exclui os replays salvos. A visualização pode ser feita em tela cheia.
5. Para usar offline, toque em **Adicionar à tela inicial** no menu do navegador. O app será instalado e funcionará sem internet.

## Rodar localmente

Requisitos: Node.js 22 ou superior.

```bash
npm install
npm run dev:http     # http://localhost:5173
npm run build        # gera a pasta dist/
npm run preview      # serve o build gerado
```

A câmera exige conexão segura (HTTPS ou `localhost`). Para testar pelo celular na mesma rede Wi-Fi, use `npm run dev` (HTTPS com certificado local) e aceite o aviso do navegador, ou publique o build no GitHub Pages.

## Publicação

O workflow `.github/workflows/deploy.yml` publica o build no GitHub Pages a cada push na branch `main`.
