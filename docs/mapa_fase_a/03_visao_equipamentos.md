# Diagrama de qualquer nó — visão futura (2026-11-24)
Cópia do doc `claude/mapa-visao-equipamentos.md` do projeto no claude.ai. Não é escopo agora; registra o que **já precisa influenciar o modelo de dados**.

## Pedido do usuário (FATO)
- Cabos acima de 12 fibras (24, 48…), com tubos.
- CEO para interconexões, com bandejas.
- Tipo/modelo da CTO, para saber quantas saídas ela tem.
- Diagrama também no site/POP de saída (onde fica a OLT) e, no futuro, rack com os equipamentos.
- Barra esquerda como paleta por categoria: **passivos** (DIO, bandeja, splitter…) e **ativos** (OLT, switch…), cadastrados no catálogo e colocados no site.
- **Um site com vários diagramas independentes que se comunicam:** rack com os ativos (e o DIO), e cada CTO/CEO no mesmo ponto como um item à parte, com diagrama próprio. Ao clicar no site no mapa, abre a lista dos itens (como no primeiro mockup do POP).
- Splitter desbalanceado é necessário para cálculos e para as possibilidades automáticas.

## Leitura (OPINIÃO)
É a mesma lógica: **o editor da caixa é o editor de qualquer nó**. NODE → PORT → LINK já cobre CTO, CEO, POP e rack; o que muda é o catálogo.
- **Site = nó pai; cada item com fibras ou portas dentro dele = filho com diagrama próprio.** O backend já tem a hierarquia: `parent_node_id`; OLT filha do POP; splitter filho de CEO/CTO/POP/torre; DIO filho de POP/torre. Os diagramas "se comunicam" pelos links entre portas de filhos diferentes (ex.: DIO do rack → cabo → CTO no mesmo site).
- **Rack** é agrupamento de ativos dentro do site, não muda o modelo.
- **Catálogo de modelos**: o modelo define portas e capacidade. O catálogo `net_equipment_models` já existe (com `ports_json`) só para ativos; estender para passivos (CTO, CEO, DIO, bandeja), não criar outro.
- **Cabo com tubos**: fibra identificada por tubo + fibra; o tubo é derivado do número da fibra.
- **Bandeja** é agrupamento de emendas dentro da CEO, não um nó novo.

## Splitter desbalanceado e cálculo de potência
- O backend já aceita desbalanceado (5/95 a 50/50) além de 1x2 a 1x64.
- O cálculo útil (potência estimada em cada caixa de uma cascata) **não depende do editor da caixa**: basta saber, por caixa, quais splitters ela tem e de qual cabo vem o sinal. Isso cabe nas Fases A/B do mapa, antes das emendas fibra a fibra.
- Para o editor: um desbalanceado é um splitter com 2 saídas de perdas diferentes.

## O que impacta agora
1. As portas vêm do modelo do equipamento (catálogo), nunca de constante no código.
2. Ao clicar no site no mapa, ele lista seus filhos; cada filho com diagrama abre o seu.
3. O cálculo de potência por caixa (com desbalanceado) entra no escopo do mapa.
