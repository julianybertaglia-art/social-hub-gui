-- Draft templates; all disabled, no approved_at.
insert into public.vital_rm_wa_templates(id,name,category,body,example_values) values
('wa_cart_24h','vital_carrinho_24h_v1','marketing','Olá, {{1}}! Você deixou produtos no carrinho da Vital Decor. Precisa de ajuda com a quantidade ou instalação? Retome sua compra aqui: {{2}}. Para não receber mais mensagens, responda SAIR.','["Ana","https://www.vitaldecor.com.br"]'::jsonb),
('wa_checkout','vital_checkout_lembrete_v1','marketing','Olá, {{1}}! Sua compra na Vital Decor ainda não foi concluída. Se quiser continuar, acesse {{2}}. Se precisar de ajuda, estamos à disposição. Para não receber mais mensagens, responda SAIR.','["Ana","https://www.vitaldecor.com.br"]'::jsonb),
('wa_pending','vital_pagamento_pendente_v1','utility','Olá, {{1}}! O pagamento do seu pedido nº {{2}} na Vital Decor ainda está pendente e se aproxima do vencimento. Consulte o pedido em {{3}}. Se já pagou, desconsidere. Para não receber mensagens, responda SAIR.','["Ana","123","https://www.vitaldecor.com.br"]'::jsonb),
('wa_declined','vital_pagamento_nao_aprovado_v1','utility','Olá, {{1}}! O pagamento por cartão do pedido nº {{2}} não foi aprovado. Pode ser uma validação de segurança. Confira os dados e se o comprador é o titular do cartão antes de tentar novamente em {{3}}. Se persistir, responda aqui para avaliarmos outra opção segura, incluindo link oficial de compra direta quando disponível. Não envie dados do cartão. Para parar as mensagens, responda SAIR.','["Ana","123","https://www.vitaldecor.com.br"]'::jsonb),
('wa_guide','vital_orientacoes_instalacao_v1','utility','Olá, {{1}}! Obrigada pelo pedido nº {{2}} na Vital Decor. Consulte as orientações de instalação e cuidados nas páginas dos produtos em {{3}}. Se precisar de ajuda, responda esta mensagem. Para parar as mensagens, responda SAIR.','["Ana","123","https://www.vitaldecor.com.br"]'::jsonb),
('wa_review','vital_avaliacao_compra_v1','marketing','Olá, {{1}}! Se já recebeu sua compra da Vital Decor, conte como foi sua experiência. Acesse {{2}} ou responda aqui se precisar de suporte. Para parar as mensagens, responda SAIR.','["Ana","https://www.vitaldecor.com.br"]'::jsonb),
('wa_cross_sell','vital_completar_decoracao_v1','marketing','Olá, {{1}}! Quer complementar a decoração do seu ambiente? Conheça outras soluções da Vital Decor em {{2}}. Para parar as mensagens, responda SAIR.','["Ana","https://www.vitaldecor.com.br"]'::jsonb),
('wa_repurchase','vital_recompra_v1','marketing','Olá, {{1}}! Está pensando em renovar mais um ambiente? Confira as opções da Vital Decor em {{2}}. Para parar as mensagens, responda SAIR.','["Ana","https://www.vitaldecor.com.br"]'::jsonb),
('wa_reactivation','vital_reativacao_v1','marketing','Olá, {{1}}! Sentimos sua falta na Vital Decor. Se quiser conhecer nossas opções de decoração, visite {{2}}. Para parar as mensagens, responda SAIR.','["Ana","https://www.vitaldecor.com.br"]'::jsonb)
on conflict(id) do nothing;
insert into public.vital_rm_automations(id,name,trigger,wait_minutes,exit_filter,channel,category,template_id,max_age_minutes,priority,coupon,enabled) values
('cart_1h','Carrinho · lembrete 1h','cart_abandoned',60,'checkout_or_order_completed','email','marketing','cart_1h',1440,10,false,false),
('cart_24h','Carrinho · prova social 24h','cart_abandoned',1440,'checkout_or_order_completed','email','marketing','cart_24h',1440,11,false,false),
('cart_wa_24h','Carrinho · WhatsApp 24h (alternativa)','cart_abandoned',1440,'checkout_or_order_completed','whatsapp','marketing','wa_cart_24h',1440,12,false,false),
('cart_72h','Carrinho · desconto 5% 72h','cart_abandoned',4320,'checkout_or_order_completed','email','marketing','cart_72h',1440,13,true,false),
('checkout_30m','Checkout · lembrete 30min após identificação','checkout_abandoned',30,'checkout_or_order_completed','email','marketing','checkout_30m',1440,20,false,false),
('checkout_wa','Checkout · WhatsApp opcional','checkout_abandoned',30,'checkout_or_order_completed','whatsapp','marketing','wa_checkout',1440,21,false,false),
('pending_email','Pix/boleto · 30min antes do vencimento','payment_pending',30,'payment_status_changed','email','utility','payment_pending',30,1,false,false),
('pending_wa','Pix/boleto · WhatsApp opcional','payment_pending',30,'payment_status_changed','whatsapp','utility','wa_pending',30,2,false,false),
('declined_email','Cartão recusado · orientação','card_declined',15,'payment_status_changed','email','utility','card_declined',1440,3,false,false),
('declined_wa','Cartão recusado · WhatsApp opcional','card_declined',15,'payment_status_changed','whatsapp','utility','wa_declined',1440,4,false,false),
('post_guide','Pós-compra · guia 1 dia','post_purchase',1440,'order_no_longer_eligible','email','utility','post_guide',4320,30,false,false),
('post_guide_wa','Pós-compra · guia WhatsApp opcional','post_purchase',1440,'order_no_longer_eligible','whatsapp','utility','wa_guide',4320,31,false,false),
('post_review','Pós-compra · avaliação 14 dias','post_purchase',20160,'order_no_longer_eligible','email','marketing','post_review',10080,40,false,false),
('post_review_wa','Pós-compra · avaliação WhatsApp opcional','post_purchase',20160,'order_no_longer_eligible','whatsapp','marketing','wa_review',10080,41,false,false),
('post_cross','Pós-compra · venda cruzada 21 dias','post_purchase',30240,'order_no_longer_eligible','email','marketing','post_cross_sell',10080,50,false,false),
('post_cross_wa','Pós-compra · venda cruzada WhatsApp opcional','post_purchase',30240,'order_no_longer_eligible','whatsapp','marketing','wa_cross_sell',10080,51,false,false),
('repurchase_email','Recompra · 50 dias','repurchase',72000,'order_no_longer_eligible','email','marketing','repurchase',14400,60,false,false),
('repurchase_wa','Recompra · WhatsApp opcional','repurchase',72000,'order_no_longer_eligible','whatsapp','marketing','wa_repurchase',14400,61,false,false),
('reactivation_email','Reativação · 90 dias','reactivation',129600,'order_no_longer_eligible','email','marketing','reactivation',10080,70,false,false),
('reactivation_wa','Reativação · WhatsApp opcional','reactivation',129600,'order_no_longer_eligible','whatsapp','marketing','wa_reactivation',10080,71,false,false)
on conflict(id) do nothing;
