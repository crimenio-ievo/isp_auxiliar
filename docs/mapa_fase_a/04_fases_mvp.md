# Mapa de rede — releitura e corte de MVP (2026-11-19)
Cópia do doc `claude/mapa-repensar-mvp.md` do projeto no claude.ai. Marcação: FATO (conferido no código/conversa) · OPINIÃO (recomendação) · HIPÓTESE (validar).

## 1. Diagnóstico de escopo (OPINIÃO)
O /mapa está tentando ser três produtos ao mesmo tempo:
1. **Documentação geográfica da rede** (onde estão POP, CTO, cabos, reservas; distâncias) — é o que a IEVO precisa já.
2. **Projeto de fibras** (diagrama de emendas/fusões, splitters por fibra, orçamento de perda) — valioso, mas é o mais caro de cadastrar e manter.
3. **Operação** (telemetria ligada à CTO, clientes por CTO, quem caiu e onde) — é onde está o retorno diário.
Com 2 técnicos e rede rural, o risco real é a ferramenta exigir cadastro detalhado demais e ninguém manter. O MVP deve entregar 1 + 3 e deixar 2 em degraus.

## 2. Fases propostas (OPINIÃO)
**Fase A — Mapear (usar já):** CTO/CEO/POP no mapa; cabos com traçado manual fácil, rota com cor, reserva somando, distância; situação projeto/ativo; ficha da CTO com portas → ONU → clientes; vínculo cliente↔CTO por proximidade (sugestão + confirmação); consulta no celular; técnico só leitura.
**Fase B — Conectar:** site agrupando equipamentos; cabo ligado a equipamento+porta (PON → CTO); origem da CTO; potência esperada × medida por CTO; "ONUs x/máx" por PON.
**Fase C — Emendar:** diagrama persistido (CTO/CEO/POP/DIO), fusões, splitters por fibra, cálculo de perda, sangria.
Futuro: fotos, histórico na ficha, OSRM, edição em lote.
Na implementação, entregar A primeiro e só então B e C.

## 3. Ideias de mercado com alto retorno e baixo custo (OPINIÃO/HIPÓTESE)
1. **Consulta de viabilidade**: endereço/coordenada → CTOs mais próximas com porta livre e distância. Usa dados que já existem; serve vendas e atendimento.
2. **QR code / código na caixa**: etiqueta na CTO abre a ficha no celular (técnico em campo, sem busca). Exige padrão de nome/código (ex.: CTO-<bairro>-<nn>).
3. **Postes como pontos opcionais** (HIPÓTESE): em rede aérea rural o traçado passa por postes; clicar em postes facilita o desenho, localiza reservas e gera a contagem de postes usados — base para projeto de compartilhamento com a distribuidora. Validar se a IEVO precisa disso.
4. **Ocupação da CTO e da PON** em cores no mapa (livre / quase cheia / cheia) — decide onde expandir.
5. **"CTO afetada"**: quando várias ONUs de uma CTO/PON caem juntas, destacar a CTO/cabo no mapa.
6. **Importação inicial**: CTOs por CSV/KML/KMZ já existe em /rede-ctos. (Em 2026-11-24 o usuário informou que a rede não existe em KMZ; o cadastro será manual.)
7. Modelo de dados de referência: ferramentas de DCIM/rede (ex.: NetBox) usam o mesmo site → equipamento → porta → cabo; confirma o NODE → PORT → LINK atual (sem reescrever o banco).

## 4. O que NÃO fazer agora (OPINIÃO)
Reescrever o renderizador/mapa; trocar o banco; diagrama de fusões completo antes de as CTOs e cabos estarem cadastrados; OSRM como requisito; fotos/histórico antes da Fase A em uso.
