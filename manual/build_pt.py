#!/usr/bin/env python3
"""Builds the Portuguese edition of the Bandeja user guide.

Screens: `LANG_UI=pt node manual/shots.js` writes manual/shots-pt/*.png from
the live client against the fake API (invented names). Layout helpers come
from build.py, so both editions look the same.
"""
import os
import build as B
from reportlab.lib.units import mm
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph,
                                PageBreak, NextPageTemplate)

HERE = os.path.dirname(os.path.abspath(__file__))
B.SHOTS = os.path.join(HERE, "shots-pt")          # shot() reads this
OUT = os.path.join(HERE, "Bandeja-Guia.pdf")
S, shot, figure, note, steps, pair = B.S, B.shot, B.figure, B.note, B.steps, B.pair
P = lambda text, style="body": Paragraph(text, S[style])


def cover(canvas, doc):
    canvas.saveState()
    band = 118 * mm
    canvas.setFillColor(B.HEAD)
    canvas.rect(0, B.PAGE_H - band, B.PAGE_W, band, stroke=0, fill=1)
    w = 36 * mm
    B.mark(canvas, B.PAGE_W / 2 - w / 2, B.PAGE_H - 62 * mm, w, B.HONEY)
    canvas.setFillColor(B.PAPER)
    canvas.setFont("Helvetica-Bold", 34)
    canvas.drawCentredString(B.PAGE_W / 2, B.PAGE_H - 80 * mm, "B A N D E J A")
    canvas.setFillColor(B.MUTED)
    canvas.setFont("Helvetica", 11)
    canvas.drawCentredString(B.PAGE_W / 2, B.PAGE_H - 89 * mm, "por YLP Solutions")
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(B.INK2)
    canvas.drawCentredString(B.PAGE_W / 2, B.MARGIN - 9 * mm, "Bandeja · por YLP Solutions")
    canvas.restoreState()


def header_footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(B.LINE)
    canvas.setLineWidth(0.5)
    top = B.PAGE_H - B.MARGIN + 6 * mm
    canvas.line(B.MARGIN, top, B.PAGE_W - B.MARGIN, top)
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(B.INK2)
    B.mark(canvas, B.MARGIN, top + 1.2 * mm, 4.6 * mm, B.HONEY)
    canvas.drawString(B.MARGIN + 6.5 * mm, top + 2 * mm, "Bandeja")
    canvas.drawRightString(B.PAGE_W - B.MARGIN, top + 2 * mm, "Guia de introdução")
    canvas.setFont("Helvetica", 9)
    canvas.drawCentredString(B.PAGE_W / 2, B.MARGIN - 9 * mm, str(doc.page))
    canvas.restoreState()


def build():
    doc = BaseDocTemplate(OUT, pagesize=B.A4, leftMargin=B.MARGIN, rightMargin=B.MARGIN,
                          topMargin=B.MARGIN, bottomMargin=B.MARGIN,
                          title="Bandeja - Guia de introdução", author="YLP Solutions")
    frame = Frame(B.MARGIN, B.MARGIN, B.CONTENT_W, B.PAGE_H - 2 * B.MARGIN, id="body")
    cover_frame = Frame(B.MARGIN, B.MARGIN, B.CONTENT_W, B.PAGE_H - B.MARGIN - 128 * mm, id="cover")
    doc.addPageTemplates([PageTemplate(id="cover", frames=[cover_frame], onPage=cover),
                          PageTemplate(id="main", frames=[frame], onPage=header_footer)])
    f = []

    # ---------- capa ----------
    f.append(NextPageTemplate("main"))
    f.append(P("Guia de introdução", "title"))
    f.append(P("Um guia curto para planear as aulas da sua academia", "sub"))
    f.append(P("O Bandeja existe para responder depressa a uma pergunta: <b>onde é que este jogador "
               "encaixa?</b> Reúne os seus clubes, treinadores, jogadores e aulas semanais num só sítio e, "
               "quando alguém pede aulas, diz-lhe que aulas lhe servem e porquê."))
    f.append(P("Todas as imagens deste guia são ecrãs reais do Bandeja, com nomes inventados. "
               "Lê-se em cerca de quinze minutos — e configura a academia em mais ou menos o mesmo tempo."))
    f.append(PageBreak())

    # ---------- 1. entrar ----------
    f.append(P("1. Entrar", "h1"))
    f.append(P("Recebe um convite por email. Tem uma ligação para escolher a sua palavra-passe; a partir "
               "daí entra sempre com o seu email e essa palavra-passe."))
    f.extend(steps(["Abra o email do convite e siga a ligação.",
                    "Escolha uma palavra-passe. Ninguém mais a vê, nem nós.",
                    "Entre. A sua academia abre logo."]))
    f.append(figure("signin", "A página de entrada. Até entrar, é tudo o que se vê: nada do planeador aparece "
                              "antes de o Bandeja saber quem é.", 0.86, 320))
    f.append(note("Uma única entrada — e é ela que escolhe a academia",
                  "Toda a gente usa o mesmo endereço e a mesma página de entrada. O que abre depende de quem "
                  "é: não cai por engano no horário de outra academia, e ninguém cai no seu. Se trabalha em duas "
                  "academias, o nome no topo passa a ser uma lista para mudar de uma para a outra."))
    f.append(P("O idioma", "h2"))
    f.append(P("O Bandeja fala português, espanhol, francês e inglês. O idioma da academia é escolhido quando a "
               "criamos e todos na academia veem o planeador nesse idioma. Antes de entrar, a página segue o "
               "idioma do navegador, e as ligações no fundo mudam-no. Para mudar o idioma da academia, basta pedir-nos."))
    f.append(P("Se a ligação falhar", "h2"))
    f.append(P("No telemóvel a rede às vezes cai por um instante. O Bandeja tenta de novo sozinho; se não houver "
               "mesmo ligação, diz <b>Sem ligação à internet</b> e abre por si quando a rede voltar."))

    # ---------- 2. início ----------
    f.append(PageBreak())
    f.append(P("2. O Início", "h1"))
    f.append(P("É o primeiro ecrã: como está a academia hoje e o que precisa de si."))
    f.append(figure("home", "O Início. Em cima, os números da semana; por baixo, as aulas de hoje, o que precisa "
                            "de atenção e os lugares ocupados por dia.", 1.0, 420))
    f.extend(steps([
        "<b>Os números</b> — lugares ocupados, aulas da semana, jogadores com aula e quem está na lista de "
        "espera. Tocar num número abre o ecrã respetivo.",
        "<b>Hoje</b> — as aulas do dia, com a próxima destacada. O número de lugares fica verde quando a aula "
        "está cheia e vermelho quando quase vazia.",
        "<b>Precisa de atenção</b> — aulas que podem abrir a partir da lista de espera, aulas com um jogador "
        "ou nenhum, jogadores sem aula, menores sem consentimento registado. Cada linha tem um botão <b>Ver</b> "
        "que leva onde se resolve.",
        "<b>Lugares ocupados por dia</b> — uma barra por dia da semana, para ver de relance onde há espaço.",
    ]))

    # ---------- 3. configuração guiada ----------
    f.append(P("3. Configurar a academia, com ajuda", "h1"))
    f.append(P("Uma academia nova abre com o cartão <b>Vamos preparar a academia</b>. A configuração guiada são "
               "cinco passos reais, feitos nos ecrãs a sério: um clube, um treinador, os jogadores, a primeira "
               "aula e colocar um jogador."))
    f.append(pair("home-empty", "onb-step",
                  "À esquerda, o Início de uma academia nova. À direita, o primeiro passo: o Bandeja abre o ecrã "
                  "certo e faz piscar o botão a carregar.", 0.47, 260))
    f.append(P("Cada passo avança sozinho quando está feito — não há botão “Seguinte”. Enquanto preenche um "
               "formulário, o guia afasta-se. Pode saltar um passo, ou carregar em <b>Terminar depois</b> e "
               "retomar no Início quando quiser. Prefere fazer sozinho? A lista por baixo do cartão tem os "
               "mesmos passos."))
    f.append(note("Os níveis são a única coisa que vale a pena acertar",
                  "Todas as recomendações assentam neles. Antes de inserir os jogadores, vale uma conversa da "
                  "equipa sobre o que significa cada nível, para dois treinadores avaliarem o mesmo jogador da "
                  "mesma forma. São permitidos meios níveis."))
    f.append(P("Prefere explorar primeiro? <b>Explorar com uma semana de exemplo</b> carrega clubes, treinadores, "
               "jogadores e aulas inventados — só numa academia vazia, para nunca se misturarem com os seus."))

    # ---------- 4. calendário ----------
    f.append(PageBreak())
    f.append(P("4. Ler o calendário", "h1"))
    f.append(P("Uma semana, o horário de lado, uma coluna por dia."))
    f.append(figure("calendar", "A semana de relance. A cor é o nível, a altura é a duração e os pontos são os lugares.", 1.0, 380))
    f.append(P("<b>A cor é o nível</b> — verdes para iniciados, azuis no meio, roxos e vermelhos para os mais "
               "fortes. <b>A altura é a duração</b>: uma aula de 90 minutos é mais alta do que uma de 60. "
               "<b>Os pontos são os lugares</b>: cheios são jogadores, vazios são lugares livres. Dois cartões "
               "lado a lado são duas aulas à mesma hora em campos diferentes."))
    f.append(pair("class-detail", "move",
                  "Tocar numa aula mostra quem lá está. <b>Mudar para…</b> só oferece horas que já funcionam: "
                  "campo livre e treinador disponível.", 0.42, 360))
    f.append(P("No computador pode também arrastar uma aula no calendário; se a nova hora não serve, ela volta "
               "ao lugar e diz porquê. Depois de mudar, aparece <b>Anular</b> durante uns segundos. O mesmo acontece quando apaga um clube, um treinador, um "
               "jogador, uma aula, um pedido, uma cobrança ou uma nota."))
    f.append(figure("filters", "<b>Filtros</b> mostram só o que procura: um intervalo de níveis, um treinador, "
                               "uma duração, ou só aulas com lugares.", 1.0, 300))

    # ---------- 5. criar uma aula ----------
    f.append(P("5. Criar uma aula", "h1"))
    f.append(P("Uma aula é um horário semanal: clube, treinador, dia e hora, duração e o nível a que se destina. "
               "Os lugares seguem a regra da academia, e pode mudá-los numa aula."))
    f.append(figure("new-class", "Se algo não encaixa — campos ocupados, treinador noutra aula, nível acima da "
                                 "certificação — o Bandeja diz tudo de uma vez antes de guardar. Pode guardar na "
                                 "mesma, porque às vezes sabe algo que ele não sabe.", 0.6, 400))

    # ---------- 6. colocar um jogador ----------
    f.append(PageBreak())
    f.append(P("6. Colocar um jogador", "h1"))
    f.append(P("É para isto que o Bandeja existe. Alguém liga a pedir aulas; em vez de ler o horário todo, "
               "descreve a pessoa uma vez e o Bandeja faz a leitura."))
    f.append(figure("place-form", "Nome, nível, clube, quantas aulas por semana, que dias e entre que horas.", 1.0, 280))
    f.append(figure("place-results", "As aulas que servem, da melhor para a pior, cada uma com uma percentagem e as "
                                     "razões. Verde conta a favor, laranja contra — e as razões deixam-no discordar "
                                     "do número.", 1.0, 340))
    f.append(P("Carregue em <b>Inscrever</b>. Se o jogador queria duas aulas por semana e só uma serve, inscreva "
               "nessa e ponha o resto na lista de espera: o Bandeja não esquece o que ainda lhe falta."))

    # ---------- 7. lista de espera ----------
    f.append(P("7. A lista de espera", "h1"))
    f.append(P("Quem não conseguiu colocar fica aqui. O Bandeja só sugere abrir uma aula quando quatro coisas "
               "coincidem: jogadores suficientes de nível compatível, uma hora que todos podem, um campo livre "
               "e um treinador habilitado e disponível. Três em quatro não chega para sugerir."))
    f.append(figure("waitlist", "Uma aula sugerida, com os jogadores de que seria feita. Um toque abre-a e "
                                "inscreve-os.", 1.0, 320))
    f.append(note("É aqui que está o dinheiro",
                  "Uma aula que nunca se teria formado é receita nova, de jogadores que já tinha. Se só vir um "
                  "ecrã por semana, veja este — o Início avisa quando há aulas para abrir."))

    f.append(P("Aulas experimentais", "h2"))
    f.append(P("<b>Nova experimental</b> marca alguém numa sessão com lugar livre ao seu nível; a mensagem com o dia e a "
               "hora fica pronta a enviar. Depois da aula, o Início lembra-o de responder: <b>Vai inscrever-se</b> dá o "
               "lugar semanal; <b>Não se inscreve</b> permite apagar também os dados da pessoa."))
    f.append(figure("trials", "Quem espera resposta, quem ainda vem, e quantos ficaram no último ano.", 1.0, 170))

    # ---------- 8. presenças ----------
    f.append(PageBreak())
    f.append(P("8. Presenças e aulas de compensação", "h1"))
    f.append(P("O calendário mostra uma semana com datas reais; as setas andam para a frente e para trás. Abra uma "
               "aula e marque cada jogador: <b>Presente</b>, <b>Faltou</b> ou <b>Avisou</b>. <b>Todos presentes</b> "
               "marca os que faltam num só toque. Os treinadores fazem-no no telemóvel, para as suas aulas."))
    f.append(figure("session", "A sessão de um dia. Só esse dia muda: a aula semanal fica como está.", 0.55, 380))
    f.append(P("<b>Cancelar esta sessão</b> cancela só esse dia e pode ficar a dever uma aula a cada jogador. Para "
               "feriados ou obras, use <b>Gerir › Dias fechados</b>, para um clube ou para toda a academia."))
    f.append(P("<b>O treinador não pode vir?</b> Na mesma janela, <b>Treinador substituto</b> entrega só esse dia a "
               "outro. Quem substitui vê a aula e os jogadores quando entra no Bandeja, até uma semana depois, e pode "
               "marcar presenças. <b>Mensagem aos jogadores</b> já leva o nome de quem vai dar a aula."))
    f.append(figure("substitute", "Quem está livre aparece primeiro; os outros dizem porque não podem.", 0.5, 170))
    f.append(figure("makeups", "Na lista de espera, as aulas em dívida e até quando. <b>Procurar sessão</b> mostra as "
                               "sessões com lugar livre ao nível do jogador; um toque marca.", 1.0, 200))
    f.append(P("Se uma falta dá direito a compensação, e durante quantos dias, decide-se nas regras da academia."))

    # ---------- 9. mensagens ----------
    f.append(PageBreak())
    f.append(P("9. Mensagens aos jogadores", "h1"))
    f.append(P("O Bandeja escreve a mensagem, mas é a academia que a envia, do seu telemóvel ou email. Encontra-a "
               "numa aula (<b>Mensagem aos jogadores</b>), numa sessão cancelada, na ficha de um jogador e nos "
               "pagamentos."))
    f.append(figure("messages", "Uma mensagem por jogador, pronta a abrir no WhatsApp ou no email, ou a copiar. A de um "
                                "menor vai para o encarregado de educação.", 0.72, 380))
    f.extend(steps([
        "Se quiser, acrescente uma linha: entra em todas as mensagens.",
        "Toque em <b>WhatsApp</b> ou <b>Email</b>. A mensagem abre já escrita e ainda a pode alterar.",
        "Envie. O Bandeja assinala as que já abriu; não sabe se foram enviadas.",
    ]))
    f.append(P("Quem não tem contacto na ficha aparece na lista, mas sem WhatsApp nem email. Em <b>Gerir › Academia › Editar</b> indica como pagar (entra "
               "nos lembretes) e o indicativo do país para os números de telefone."))

    # ---------- 10. pagamentos ----------
    f.append(PageBreak())
    f.append(P("10. Pagamentos", "h1"))
    f.append(P("Diga uma vez o preço de 1, 2, 3 ou 4 aulas por semana, nas regras da academia. Todos os meses, "
               "<b>Criar as mensalidades</b> calcula a de cada jogador pelas aulas em que está. Repetir nunca cobra "
               "duas vezes, e um jogador pode ter uma mensalidade própria. Nas regras pode também escolher que seja o "
               "Bandeja a criá-las no dia 1 de cada mês, mesmo sem ninguém com sessão iniciada."))
    f.append(figure("payments", "O mês: o que devia entrar, o que entrou e o que falta. O que está em atraso aparece "
                                "primeiro, a vermelho.", 1.0, 360))
    f.extend(steps([
        "<b>Registar pagamento</b> pergunta quanto, como e quando. Enganou-se? <b>Anular</b> volta atrás.",
        "<b>Lembrar em atraso</b> escreve um lembrete para cada um, com a forma de pagar.",
        "<b>Outra cobrança</b> serve para um torneio, uma raquete, uma aula particular.",
        "<b>Exportar CSV</b> guarda o mês numa folha de cálculo, para o contabilista.",
    ]))
    f.append(P("O que ficou por pagar noutros meses, por mais antigo que seja, aparece num aviso no topo. O Bandeja "
               "não recebe o dinheiro: regista o que combinou e o que recebeu. Só o dono e o coordenador veem "
               "pagamentos."))
    f.append(PageBreak())
    f.append(P("Faturas", "h2"))
    f.append(P("As faturas são feitas pela aplicação de faturação certificada da própria academia, nunca pelo Bandeja. O "
               "dono liga-a uma vez, em <b>Pagamentos &gt; Ligar</b>, iniciando sessão na página da própria aplicação, e "
               "escolhe o IVA: pergunte ao seu contabilista qual se aplica. Hoje funciona com o InvoiceXpress. Uma "
               "aplicação que o Bandeja não conhece é recusada."))
    f.append(P("A partir daí cada pagamento tem a sua fatura, poucos segundos depois, ou em minutos se já fechou o planeador. O botão da "
               "fatura, em cada mensalidade, mostra-a, abre-a, ou diz porque não foi emitida."))
    f.append(figure("invoices", "A fatura de um pagamento, com o seu número.", .62, 200))
    f.append(P("Uma fatura não pode ser alterada nem apagada. <b>Anular</b> um pagamento que já a tem avisa primeiro e "
               "emite uma nota de crédito. O NIF e o nome a faturar estão na ficha do jogador; sem nome, a de um menor "
               "vai para o encarregado. Sem aplicação ligada, os pagamentos registam-se como sempre, sem faturas."))
    f.append(PageBreak())
    f.append(P("Pagar em partes e quem deve", "h2"))
    f.append(P("Um pagamento pode cobrir várias mensalidades de uma vez, ou só parte de uma: escolha a que se destina e "
               "escreva o valor. Se não chegar, paga-se primeiro o mais antigo e o resto fica por pagar. <b>Quem deve</b> "
               "soma todos os meses de cada jogador, e junta irmãos com o mesmo contacto. Para retirar um pagamento "
               "parcial, toque no lápis da cobrança."))
    f.append(figure("pay-part", "Um pagamento para tudo o que um jogador deve, ou só para uma parte.", .62, 260))
    f.append(P("Packs de aulas", "h2"))
    f.append(P("<b>+ Pack</b> vende várias aulas juntas, por exemplo 10. Cada aula com presença marcada desconta uma, e o "
               "Início avisa quando resta uma ou nenhuma. O preço é uma cobrança como as outras. Enquanto o pack durar o "
               "jogador não tem mensalidade; <b>Terminar</b> volta a ela. Se uma falta sem aviso desconta aula, "
               "decide-se nas regras da academia."))
    f.append(figure("packs", "<b>Packs</b> mostra quantas aulas restam a cada jogador.", 1.0, 170))
    f.append(PageBreak())
    f.append(P("Horas e pagamento dos treinadores", "h2"))
    f.append(P("Em <b>Gerir › Horas dos treinadores</b> vê o que cada treinador deu em cada mês. As sessões canceladas "
               "não contam, e as de um substituto contam para quem as deu. Mudar ou apagar uma aula não altera as horas "
               "já dadas. <b>Exportar CSV</b> guarda uma linha por sessão."))
    f.append(P("<b>Definir valor</b> dá a um treinador um preço por hora, para todos os meses ou a partir de um: um aumento "
               "não altera os meses anteriores. O Bandeja mostra então quanto deve a cada um, e <b>Pagar</b> regista o "
               "que pagou. O dinheiro envia-o como costuma fazer."))
    f.append(figure("coach-hours", "<b>Sessões</b> mostra cada dia, e onde faltou marcar presenças.", 1.0, 260))

    f.append(PageBreak())
    f.append(P("Resumo do mês", "h2"))
    f.append(P("Em <b>Gerir › Resumo do mês</b> tem o mês numa página, ao lado do anterior: aulas dadas, presenças, lugares "
               "ocupados, quem entrou e quem saiu, e dinheiro. <b>Imprimir ou guardar em PDF</b> deixa-o pronto para uma "
               "reunião. Lugares, entradas e saídas contam-se desde o dia em que o Bandeja começou a guardá-los."))
    f.append(figure("summary", "«Recebido» é o que foi pago nesse mês, seja de que mês for.", 1.0, 330))

    # ---------- 11. ficha do jogador ----------
    f.append(PageBreak())
    f.append(P("11. A ficha do jogador", "h1"))
    f.append(P("Toque no nome de um jogador, em qualquer ecrã, e abre a ficha dele: tudo o que precisa quando um pai "
               "pergunta como está a correr."))
    f.append(figure("player-card", "Aulas, presenças dos últimos 12 meses, compensações, pagamentos, histórico de nível "
                                   "e notas. Um quadrado por sessão: verde veio, laranja avisou, vermelho faltou.", 0.62, 470))
    f.append(P("<b>O nível</b> fica registado sozinho sempre que muda, com a data e quem o mudou. <b>As notas</b> são "
               "da equipa: o treinador escreve as dos seus jogadores e só apaga as que escreveu. Quem tem o perfil "
               "de consulta não as vê, e um treinador não vê pagamentos."))
    f.append(P("<b>Pôr em pausa</b> serve para quem está lesionado ou fora: indique o primeiro e o último dia. O lugar "
               "semanal continua a ser seu, mas nesses dias pode ser usado por outra pessoa, e os dias são descontados na "
               "mensalidade. Em <b>Gerir › Jogadores</b> vê quem está em pausa; <b>Voltou hoje</b> termina-a."))

    # ---------- 12. jogadores e proteção de dados ----------
    f.append(PageBreak())
    f.append(P("12. Jogadores e proteção de dados", "h1"))
    f.append(figure("manage-players", "Os jogadores ordenados por nível. <b>&lt;18</b> marca menores; "
                                      "<b>sem consentimento</b>, os que ainda não o têm registado.", 1.0, 260))
    f.append(P("Num jogador menor de 18 anos, marque <b>Menor de 18 anos</b>: o Bandeja passa a pedir o nome e o "
               "contacto do encarregado de educação e não guarda sem eles. Quando tiver o consentimento para "
               "tratar os dados do jogador — num menor, dado pelo encarregado — marque-o e diga como foi dado."))
    f.append(figure("player-minor", "O Bandeja regista sozinho quando e por quem o consentimento foi registado. "
                                    "Guarde o formulário assinado: é ele que vale.", 0.58, 420))
    f.append(P("O Bandeja também não guarda o histórico para sempre: presenças, dias fechados, compensações terminadas "
               "e registo de atividade são eliminados ao fim de 24 meses, ou do prazo que escolher nas regras da "
               "academia. Jogadores, notas, níveis e pagamentos ficam até os apagar."))
    f.append(note("Durante o período de teste",
                  "Use iniciais ou nomes inventados em vez de jogadores reais, sobretudo menores, até o acordo "
                  "de proteção de dados estar assinado. O Bandeja funciona exatamente da mesma forma."))

    # ---------- 13. treinadores e perfis ----------
    f.append(P("13. Treinadores e quem vê o quê", "h1"))
    f.append(P("Cada pessoa da academia tem um perfil:"))
    f.extend(steps([
        "<b>Dono</b> e <b>coordenador</b> — veem e alteram tudo.",
        "<b>Treinador</b> — vê só as suas aulas e os jogadores delas, com o contacto do encarregado para o "
        "caso de ser preciso no campo. Marca presenças e escreve notas; não vê pagamentos, a lista de espera nem o resto da academia.",
        "<b>Consulta</b> — vê a semana, sem contactos nem dados de encarregados, e não altera nada.",
    ]))
    f.append(figure("coach-email", "Para um treinador ver as suas aulas, ponha na ficha dele o email com que entra "
                                   "no Bandeja. Peça-nos para o convidar com esse email.", 0.58, 330))

    # ---------- 14. regras ----------
    f.append(PageBreak())
    f.append(P("14. À sua maneira", "h1"))
    f.append(P("As academias não concordam em nada disto, por isso as regras são suas, em <b>Gerir › Academia › "
               "Editar</b>. Mude-as e todas as recomendações mudam com elas."))
    f.append(figure("rules", "Escala de níveis, tolerância, jogadores por aula, durações e até que nível cada "
                             "grau de treinador pode dar.", 0.58, 420))
    f.append(P("A <b>tolerância de nível</b> é a que merece reflexão. Com 1, um jogador de nível 5 vê aulas de "
               "4, 5 e 6. Com 0, só de 5 — grupos mais iguais, que enchem mais devagar. Com 2, enchem depressa "
               "e jogam com mais diferença."))
    f.append(P("Horário dos campos e dos treinadores", "h2"))
    f.append(P("Se só tem os campos a certas horas, diga-o em <b>Gerir › Clubes</b>: por exemplo, 3 campos à terça "
               "e à quinta, das 18:00 às 22:00. Em <b>Gerir › Treinadores</b> faz o mesmo com as horas em que cada um "
               "trabalha. Sem horário, tudo funciona como dantes: todos os campos e treinadores, toda a semana."))
    f.append(figure("court-hours", "O Bandeja deixa de sugerir aulas fora dessas horas e o calendário mostra-as às "
                                   "riscas. As aulas que já existem não mudam: as que ficarem de fora aparecem no "
                                   "<b>Início</b>, para decidir o que fazer.", 0.58, 290))
    f.append(P("O calendário mostra das 08:00 às 22:00 e estica sozinho quando o clube tem uma aula ou um campo mais "
               "cedo ou mais tarde. Para um campo aberto até à meia-noite, ponha 00:00 no fim."))

    # ---------- 15. telemóvel ----------
    f.append(P("15. No telemóvel", "h1"))
    f.append(P("O mesmo endereço funciona no telemóvel, com a semana um dia de cada vez e os separadores em baixo."))
    f.append(pair("mobile", "mobile-waitlist",
                  "À esquerda, o dia: toque num dia em cima, numa aula para ver quem lá está. À direita, a lista "
                  "de espera, com cada pedido num cartão.", 0.4, 255))
    f.append(P("<b>Para o telemóvel</b>, no Calendário, guarda as próximas 12 semanas de aulas num ficheiro. Abra-o e o "
               "telemóvel propõe pô-las no seu calendário. É uma cópia: se uma aula mudar, volte a adicioná-la."))

    # ---------- 16. o que gostaríamos de saber ----------
    f.append(P("16. O que gostaríamos de saber", "h1"))
    f.append(P("Está entre as primeiras academias a usar o Bandeja, e o objetivo do teste é descobrir onde não "
               "encaixa. Tudo é útil, mas sobretudo:"))
    f.extend(steps([
        "<b>O Início ajuda?</b> Diz-lhe logo o que precisa de si?",
        "<b>Colocar um jogador é mais rápido?</b> Cronometre uma vez contra a sua forma atual.",
        "<b>As recomendações fizeram sentido?</b> Se discordou de alguma, diga-nos qual e porquê — é o mais "
        "valioso que nos pode dizer.",
        "<b>A lista de espera encontrou-lhe alguma aula que lhe teria escapado?</b>",
    ]))
    f.append(note("Algo parece errado?",
                  "Se uma alteração não fica guardada, o Bandeja avisa numa barra vermelha no topo em vez de "
                  "falhar em silêncio — uma captura de ecrã dela é o mais útil que nos pode enviar. "
                  "<b>Gerir › Academia › Enviar sugestões</b> chega-nos de qualquer parte da aplicação."))

    doc.build(f)
    print("built:", OUT)


if __name__ == "__main__":
    build()
