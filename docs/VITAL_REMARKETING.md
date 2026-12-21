# Vital Decor · TidePlace remarketing (proposta em dry-run)

## Arquitetura e ordem das PRs
1. Ingestão: webhook HMAC e fila de eventos, polling paginado de orders e checkouts, contatos deduplicados e snapshots mínimos.
2. Worker: regras desativadas, reserva transacional por contato (24h / 3 por 7 dias, ambas as vias), verificação da compra em tempo real, horário 08:00–20:59 BRT, falha fechada. Registro de envios incertos exige reconciliação manual; não tente reclamar jobs.
3. Resend: HTML preto/dourado, UTM, assinatura de descadastro, supressão, webhook autenticado.
4. WhatsApp: Meta Cloud usando a conexão Vital (não a Gui), opt-out, autorização registrada e modelos com status consultado. Não cadastrar automaticamente modelos.
5. Sequências: 20 regras, 11 textos de e-mail, 9 modelos pt_BR. Todos desativados. Textos estão em `app/lib/server/remarketing/sequences.mjs` e na aba Remarketing.
6. Painel: CRM Vital > Remarketing, acesso proprietário, alteração de regras, prévia e teste, métricas 30 dias, limpeza de dados.

**Não publicar nem aplicar migrações sem revisão.** O arquivo vercel.json mantém deploy automático desativado. Este branch não registra webhooks, não cria descontos, não configura DNS, não envia comunicações e não aplica migrations em produção.

## Variáveis (server-side salvo se explicitamente públicas)
Reutilizar: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (ou SUPABASE_SECRET_KEY), NUVEMSHOP_VITAL_STORE_ID=7938728, NUVEMSHOP_VITAL_ACCESS_TOKEN, NUVEMSHOP_VITAL_USER_AGENT, NUVEMSHOP_VITAL_APP_CLIENT_SECRET, META_GRAPH_API_VERSION (conexão Vital no banco).
- VITAL_REMARKETING_CRON_SECRET: segredo aleatório longo; autenticação Bearer dos endpoints internos.
- VITAL_RM_IDENTITY_SECRET: segredo estável forte, HMAC de contatos/supressões; **não rotacionar sem migração de hashes**.
- VITAL_RM_UNSUBSCRIBE_SECRET: segredo forte distinto.
- VITAL_RM_PUBLIC_BASE_URL: URL HTTPS oficial de produção do TidePlace.
- VITAL_RM_INGEST_ENABLED=false: ativar após migrações e validação do HMAC.
- VITAL_RM_MODE=dry_run, VITAL_RM_SEND_ENABLED=false: bloquear envios reais. Para liberação futura, ambos precisam ser alterados (live/true), ingestão ativa e worker legado desabilitado.
- VITAL_PAYMENT_RECOVERY_ENABLED=false: manter o worker legado desligado durante a migração, sem dois fluxos concorrentes.
- VITAL_RM_START_AT: ISO 8601 de início aprovado; nenhum pedido/checkout anterior é elegível para recuperação live, evitando disparo retroativo.
- VITAL_RM_PAYMENT_DETAILS_VERIFIED=false: ativar só após verificar retorno sanitizado de pedidos Vital Pix/boleto pendentes e cartão recusado reais.
- VITAL_RM_SOCIAL_PROOF_VERIFIED=false: conferir nota 4,8 e 22 avaliações antes de aprovar o texto.
- VITAL_RM_COUPONS_ENABLED=false: só liberar depois de validar write permission e precisão de validade do cupom em loja de teste. Código único por job do contato/carrinho, 5%, 48h, 1 uso, não cumulativo, sem frete.
- RESEND_API_KEY, VITAL_RECOVERY_EMAIL_FROM=Vital Decor <atendimento@vitaldecor.com.br>, VITAL_RESEND_DOMAIN_VERIFIED=false, VITAL_RM_RESEND_WEBHOOK_SECRET (whsec_... do webhook).
- VITAL_RM_WA_ENABLED=false; VITAL_RM_WA_TEMPLATE_ADMIN_ENABLED=false (submissão explícita ao Meta Manager após revisão).
- VITAL_RM_TEST_SEND_ENABLED=false, VITAL_RM_TEST_EMAIL, VITAL_RM_TEST_PHONE (destinos pessoais únicos, normalizados; não cadastrar contatos de clientes nestas variáveis).
- VITAL_RM_MAINTENANCE_ENABLED=false, VITAL_RM_RETENTION_ENABLED=false: habilitar somente após revisão de política LGPD.

## Nuvemshop
Rota webhook: POST /api/integrations/vital-nuvemshop/remarketing. Registrar somente os webhooks documentados order/created, order/paid, order/pending, order/voided, order/updated, order/cancelled. Validar x-linkedstore-hmac-sha256 com client secret do app. ID no corpo é ID de recurso, não ID de evento; usar event_id quando enviado ou store+tipo+recurso+event_launch_ts, reconciliar snapshot por chave/versão quando não houver data de evento. Checkout/created e checkout/updated foram tratados defensivamente mas não constam no catálogo oficial. Não presumir disponibilidade.
- GET /orders?aggregates=transactions (read_orders). Se o token não retorna aggregates, validar permissões antes de liberar. order/voided não garante recusa de cartão; regras exigem cartão + failed + código explícito card_rejected. Alto risco, duplicidade, deny list e excesso de tentativas ficam em revisão humana. Sem código específico: só candidato, sem disparo. O objeto info.external_resource_expires_at pode fornecer o vencimento de uma transação Pix/boleto pendente; ausência impede envio de lembrete antes de vencer. Nunca persistir CPF, cartão, boleto/código Pix, score, endereço ou payload integral.
- GET /checkouts: visibilidade somente após a segunda etapa, até 6h após abandono; a espera de 30min inicia quando observado pela API, não quando o cliente saiu. Carrinhos anteriores exigem app NubeSDK, eventos cart:update/customer:update, identidade autenticada/consentimento e confirmação server-side de carrinho e pedido; não confiar em PII ou eventos de navegador sem autenticação. Carrinho está **bloqueado** até essa integração; cupom do último passo não dispara.
- O código suporta conferência por customer_id ou e-mail via q + tokens de checkout; falta validar a API da loja. Se erro/incompleto, não envia.
- Um e-mail de marketing e WhatsApp no mesmo intervalo infringiriam o limite global. Email tem prioridade; WhatsApp é alternativa opcional e pode ser adiado/bloqueado. Passos não devem ser reenviados.
- Comprovação da URL de retorno/vencimento, credenciais e limites API deve ser validada com pedido de teste. Não prometer recuperação de carrito anônimo.

## Resend / Homehost
Recomendado Resend porque o Tide já usa o adaptador HTTP e não precisa de SES/IAM/sandbox; SDK não é dependência. Criar/verificar vitaldecor.com.br em https://resend.com/domains, escolher região e copiar os registros daquela conta. Não inventar a chave DKIM ou endpoint MX da região. Normalmente:
- TXT `send.vitaldecor.com.br` = `v=spf1 include:amazonses.com ~all` (conferir valor do painel).
- MX `send.vitaldecor.com.br` = `feedback-smtp.<região>.amazonses.com`, prioridade 10, **copiar região real**.
- TXT `resend._domainkey.vitaldecor.com.br` = chave pública DKIM gerada na conta (copiar integralmente).
- TXT `_dmarc.vitaldecor.com.br` = `v=DMARC1; p=none` inicial APENAS se não houver DMARC vigente. Manter política existente e revisar em vez de duplicar. Evoluir após monitoramento.
Não trocar MX do domínio raiz nem SPF já existente; preservar atendimento@vitaldecor.com.br. Conferir host sem duplicar domínio no painel Homehost. Habilitar rastreamento aberto/clique somente após revisão de privacidade. Webhook Resend POST /api/integrations/vital-remarketing/resend para delivered/opened/clicked/bounced/complained/suppressed. Assinatura Svix e proteção temporal. Endpoint de saída POST /api/vital-remarketing/unsubscribe, GET oferece confirmação.

## Agendamento
Configurar scheduler HTTPS com Authorization: Bearer <VITAL_REMARKETING_CRON_SECRET>, depois da publicação autorizada. Usar Supabase Cron + pg_net/Vault (evita limite de plano Vercel e mantém vercel.json inalterado): GET /api/internal/vital-remarketing-ingest a cada 5 minutos; GET /api/internal/vital-remarketing-worker a cada 5 minutos; GET /api/internal/vital-remarketing-maintenance diariamente. Não salvar URL/segredo em SQL de migração público. Evitar concorrência do cron de ingestão. Verificar respostas, incompletude, erros e limites. Worker lê candidatos em lotes; se atingir 1.000 em um gatilho, revisar e paginar antes de ativar.

## Testes e aprovação
- `npm ci && npm test && npm run build`.
- Aplicar as 5 migrations em projeto Supabase de teste, verificar RLS / service role, tentar HMAC errado, loja errada, evento repetido e status fora de ordem. Simular pedidos, checkouts e pagamento pós-agendamento.
- Teste de limites, opt-in, revogação, duplicidade concorrente, hora limite, webhook/retry e descadastro. Não usar contatos reais.
- Em CRM > Remarketing, conferir modo Simulação, selecionar regra, colocar seu próprio e-mail/telefone e clicar Simular envio (HTML ou texto). Nenhuma chamada ao provedor nem cupom.
- Teste real só se expressamente autorizado: configure allowlist pessoal e VITAL_RM_TEST_SEND_ENABLED=true. WhatsApp exige modelo aprovado na Meta, inclusive em teste. Cupom na prévia é fictício sem valor.
- Submeta/consulte modelos em WhatsApp Manager (https://business.facebook.com/wa/manage/message-templates/). Não use Utility para conteúdo promocional; Meta pode reclassificar/rejeitar e worker bloqueia modelos cujo corpo/categoria/status divergem. Registre opt-in explícito (origem, data, referência da evidência) no CRM. Não inferir consentimento por compra.
- Ative uma automação de cada vez só após aprovação e verificação. O modo global permanece dry_run até autorização separada. Use read-only por padrão e desative fallback legado antes do live.

## LGPD, retenção e métricas
RLS em todas tabelas, acesso service-role e painel proprietário. Dados mínimos de contato (nome, canal, identificador cliente) e snapshot allowlist. Revogação por descadastro ou WhatsApp SAIR/PARAR; hash de supressão prevalece. Retenção base: eventos/receipts 30 dias, snapshots e mensagens/atribuições 120 dias; contatos antigos sem vínculo são excluídos, envios incertos precisam revisão; manter hash mínimo de supressão para respeitar descadastro. Validar período com responsável LGPD; nenhum dado de compra deve ser exportado ao provedor além do necessário; nenhum dado de cartão.
Métricas 30 dias: enviados = aceitos pelo provedor; entrega e leitura/abertura/clique via eventos; WhatsApp não fornece clique do link via Cloud API, portanto não inferir cliques. Receita bruta, não líquida, atribuição por pedido pago diretamente, token coincidente ou UTM comprovada devolvida pela loja, última mensagem elegível em até 7 dias, sem dupla contagem. Se UTM não for retornada, métricas por UTM ficam sem atribuição, não estimar. Remover cancelados/reembolsados conhecidos. Métrica de abertura pode ser imprecisa; não usar como prova de leitura.

## Referências oficiais
- https://nuvemshop.dev/en-US/docs-api/resources/2025-03/webhook
- https://nuvemshop.dev/en-US/api/resources/2025-03/order
- https://nuvemshop.dev/api/resources/2025-03/transaction
- https://tiendanube.github.io/api-documentation/resources/abandoned-checkout
- https://nuvemshop.dev/en-US/apps/nube-sdk/events/cart
- https://resend.com/domains
