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
                                PageBreak, KeepTogether, Table, TableStyle,
                                NextPageTemplate)

HERE = os.path.dirname(os.path.abspath(__file__))
B.SHOTS = os.path.join(HERE, "shots-pt")          # shot() reads this
OUT = os.path.join(HERE, "Bandeja-Guia.pdf")
S, shot, figure, note, steps = B.S, B.shot, B.figure, B.note, B.steps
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


def pair(a, b, caption, frac=0.42, max_h=380):
    t = Table([[shot(a, frac, max_h), shot(b, frac, max_h)]], colWidths=[B.CONTENT_W / 2] * 2)
    t.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "CENTER"), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    return KeepTogether([t, P(caption, "caption")])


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
               "Lê-se em cerca de dez minutos — e configura a academia em mais ou menos o mesmo tempo."))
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
                  "é: não cai por engano no horário de outra academia, e ninguém cai no seu."))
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
               "ao lugar e diz porquê. Depois de mudar, aparece <b>Anular</b> durante uns segundos."))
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

    # ---------- 8. jogadores e proteção de dados ----------
    f.append(PageBreak())
    f.append(P("8. Jogadores e proteção de dados", "h1"))
    f.append(figure("manage-players", "Os jogadores ordenados por nível. <b>&lt;18</b> marca menores; "
                                      "<b>sem consentimento</b>, os que ainda não o têm registado.", 1.0, 260))
    f.append(P("Num jogador menor de 18 anos, marque <b>Menor de 18 anos</b>: o Bandeja passa a pedir o nome e o "
               "contacto do encarregado de educação e não guarda sem eles. Quando tiver o consentimento para "
               "tratar os dados do jogador — num menor, dado pelo encarregado — marque-o e diga como foi dado."))
    f.append(figure("player-minor", "O Bandeja regista sozinho quando e por quem o consentimento foi registado. "
                                    "Guarde o formulário assinado: é ele que vale.", 0.58, 420))
    f.append(note("Durante o período de teste",
                  "Use iniciais ou nomes inventados em vez de jogadores reais, sobretudo menores, até o acordo "
                  "de proteção de dados estar assinado. O Bandeja funciona exatamente da mesma forma."))

    # ---------- 9. treinadores e perfis ----------
    f.append(P("9. Treinadores e quem vê o quê", "h1"))
    f.append(P("Cada pessoa da academia tem um perfil:"))
    f.extend(steps([
        "<b>Dono</b> e <b>coordenador</b> — veem e alteram tudo.",
        "<b>Treinador</b> — vê só as suas aulas e os jogadores delas, com o contacto do encarregado para o "
        "caso de ser preciso no campo. Não vê a lista de espera nem o resto da academia.",
        "<b>Consulta</b> — vê a semana, sem contactos nem dados de encarregados, e não altera nada.",
    ]))
    f.append(figure("coach-email", "Para um treinador ver as suas aulas, ponha na ficha dele o email com que entra "
                                   "no Bandeja. Peça-nos para o convidar com esse email.", 0.58, 330))

    # ---------- 10. regras ----------
    f.append(PageBreak())
    f.append(P("10. À sua maneira", "h1"))
    f.append(P("As academias não concordam em nada disto, por isso as regras são suas, em <b>Gerir › Academia › "
               "Editar</b>. Mude-as e todas as recomendações mudam com elas."))
    f.append(figure("rules", "Escala de níveis, tolerância, jogadores por aula, durações e até que nível cada "
                             "grau de treinador pode dar.", 0.58, 420))
    f.append(P("A <b>tolerância de nível</b> é a que merece reflexão. Com 1, um jogador de nível 5 vê aulas de "
               "4, 5 e 6. Com 0, só de 5 — grupos mais iguais, que enchem mais devagar. Com 2, enchem depressa "
               "e jogam com mais diferença."))

    # ---------- 11. telemóvel ----------
    f.append(P("11. No telemóvel", "h1"))
    f.append(P("O mesmo endereço funciona no telemóvel, com a semana um dia de cada vez e os separadores em baixo."))
    f.append(pair("mobile", "mobile-waitlist",
                  "À esquerda, o dia: toque num dia em cima, numa aula para ver quem lá está. À direita, a lista "
                  "de espera, com cada pedido num cartão.", 0.4, 400))

    # ---------- 12. o que gostaríamos de saber ----------
    f.append(P("12. O que gostaríamos de saber", "h1"))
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
