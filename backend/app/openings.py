from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Situation:
    """Типовая ситуация внутри дебюта: отбор задач по OpeningTags и темам Lichess."""

    id: str
    title: str
    description: str
    tags: tuple[str, ...] = ()
    prefixes: tuple[str, ...] = ()
    themes: tuple[str, ...] = ()
    themes_all: tuple[str, ...] = ()
    exclude_themes: tuple[str, ...] = ()

    def matches(self, opening_tags: set[str], themes: set[str]) -> bool:
        if self.tags:
            if not (set(self.tags) & opening_tags):
                return False
        elif self.prefixes:
            if not any(tag.startswith(prefix) for tag in opening_tags for prefix in self.prefixes):
                return False
        else:
            return False
        if self.themes and not (set(self.themes) & themes):
            return False
        if self.themes_all and not set(self.themes_all) <= themes:
            return False
        if self.exclude_themes and (set(self.exclude_themes) & themes):
            return False
        return True


@dataclass(frozen=True)
class Opening:
    id: str
    title: str
    eco: str
    moves: str
    summary: str
    ideas: tuple[str, ...]
    lines: tuple[str, ...]
    situations: tuple[Situation, ...]


FRENCH_PREFIX = "French_Defense"

LONDON_PREFIXES = (
    "Queens_Pawn_Game_London_System",
    "Queens_Pawn_Game_Accelerated_London_System",
    "Indian_Defense_London_System",
    "Indian_Defense_Accelerated_London_System",
    "London_System",
    "Grob_Opening_London_Defense",
)

OPENINGS: tuple[Opening, ...] = (
    Opening(
        id="french",
        title="Французская защита",
        eco="C00–C19",
        moves="1.e4 e6",
        summary=(
            "Французская защита — полуоткрытый дебют 1.e4 e6, обычно с 2.d4 d5. Чёрные "
            "занимают центр пешками d5/e6 и сразу атакуют d4 ходом …c5, а белые получают "
            "пространство и клин d4–e5 или размениваются в центре. Борьба идёт вокруг d4: "
            "белые атакуют королевский фланг и тёмные поля, чёрные — ферзевый фланг, пешки "
            "c3/c2 и центр. «Французский слон» c8 часто заперт пешками e6 и d5, а вариант "
            "Вейнваля и «отравленная пешка» особенно остры."
        ),
        ideas=(
            "Белые: закрепляют клин d4–e5 (c3, Nf3, Bd3, a3/b4) или размениваются в центре; в Вейнвале после 5.a3 Bxc3+ 6.bxc3 получают пару слонов и игру по тёмным полям (Qg4/h4, Bd3, Bg5/h6).",
            "Белые в «атаке»: при ...f6 бьют exf6; в гамбите Милнер-Барри (6.Bd3) отдают пешку d4 за развитие и быстрое давление на f7.",
            "Чёрные: …c5, …Qb6, …Nc6, …Bd7 и …f6 давят на d4/e5; размены …cxd4 и …dxc3 разрушают базу белого центра.",
            "Чёрные в Вейнвале: …Qa5/…Qc7, …Nbc6, …Bd7–a4; в «отравленной пешке» — жертва g7/h7 ради линии g и вскрытия центра.",
            "«Французский слон» c8: …Bd7–b5, …b6/…Ba6 или размен; в закрытых позициях — …Ne7–f5.",
            "Типичные тактические мотивы: жертвы на f7 и g7, вскрытые нападения, связки и матовые атаки на задержавшегося в центре короля.",
        ),
        lines=(
            "3.Nc3 Bb4 — вариант Вейнваля (C15)",
            "3.Nc3 Bb4 4.e5 c5 5.a3 Bxc3+ 6.bxc3 Ne7 7.Qg4 Qc7 8.Qxg7 Rg8 9.Qxh7 — «отравленная пешка» (C18)",
            "3.Nc3 Nf6 4.Bg5 Be7 5.e5 Nfd7 6.Bxe7 Qxe7 — классическая система (C14)",
            "3.Nc3 Nf6 4.Bg5 dxe4 5.Nxe4 Be7 — классическая система, вариант Бёрна (C13)",
            "3.Nc3 Nf6 4.e5 Nfd7 5.f4 c5 6.Nf3 Nc6 — вариант Стейница / Болеславского (C11)",
            "3.Nd2 c5 4.exd5 exd5 5.Ngf3 Nc6 — система Тарраша, открытая система (C07–C09)",
            "3.e5 c5 4.c3 Nc6 5.Nf3 Qb6 6.a3 — атака, главная линия (C02)",
            "3.e5 c5 4.c3 Nc6 5.Nf3 Qb6 6.Bd3 cxd4 7.cxd4 Bd7 8.O-O — атака, гамбит Милнер-Барри (C02)",
            "3.exd5 exd5 4.Nf3 Nf6 5.Bd3 Bd6 6.O-O O-O — разменный вариант (C01)",
            "3.Nc3 dxe4 4.Nxe4 — вариант Рубинштейна (C10)",
        ),
        situations=(
            Situation(
                id="all",
                title="Все задачи французской защиты",
                description=(
                    "Любая задача, начавшаяся во французской защите, — от главных вариантов "
                    "после 1.e4 e6 до типовых тактических развязок в её структурах."
                ),
                prefixes=(FRENCH_PREFIX,),
            ),
            Situation(
                id="advance",
                title="Атака (3.e5)",
                description=(
                    "Белые запирают центр клином d4–e5 и крепят его (c3, Nf3, Bd3, a3/b4). "
                    "Чёрные подрывают центр ходами …c5, …Nc6 и …Qb6, белые ищут игру на "
                    "королевском фланге, а в гамбите Милнер-Барри отдают пешку d4 ради быстрого "
                    "давления на f7."
                ),
                tags=("French_Defense_Advance_Variation",),
            ),
            Situation(
                id="exchange",
                title="Разменный вариант (3.exd5 exd5)",
                description=(
                    "Пешки в центре разменяны, позиция выглядит симметричной — и именно здесь "
                    "часто прячутся быстрые тактические удары за счёт отставания в развитии."
                ),
                tags=("French_Defense_Exchange_Variation",),
            ),
            Situation(
                id="tarrasch",
                title="Вариант Тарраша (3.Nd2)",
                description=(
                    "Белые избегают связки Bb4 и готовят e5 или размен. Чёрные отвечают …c5 и "
                    "давят на d4: типичны открытые линии, изолированные пешки и удары по центру."
                ),
                tags=("French_Defense_Tarrasch_Variation",),
            ),
            Situation(
                id="winawer",
                title="Вариант Вейнваля (3.Nc3 Bb4)",
                description=(
                    "Чёрные меняют слона на коня c3 и соглашаются на сдвоенные пешки белых. "
                    "После 5.a3 Bxc3+ 6.bxc3 у белых пара слонов и игра по тёмным полям "
                    "(Qg4/h4, Bd3, Bg5/h6), у чёрных — …Qa5/…Qc7, …cxd4/…dxc3 и линия b. "
                    "«Отравленная пешка» (Qxg7 и Qxh7) — типичные жертвы и матовые атаки."
                ),
                tags=("French_Defense_Winawer_Variation",),
            ),
            Situation(
                id="classical",
                title="Классический вариант (3.Nc3 Nf6 4.Bg5)",
                description=(
                    "Белые выставляют слона на g5 и давят на коня f6, чёрные надёжно защищают "
                    "короля и ищут контригру в центре. Типичны связки, подрывы цепи и атаки с "
                    "жертвами; сюда же примыкают варианты Бёрна (4…dxe4) и Мак-Катчена (4…Bb4)."
                ),
                tags=("French_Defense_Classical_Variation",),
            ),
            Situation(
                id="rubinstein",
                title="Вариант Рубинштейна (3.Nc3 dxe4)",
                description=(
                    "Чёрные разменивают пешки в центре и стремятся к упрощениям, но отстают в "
                    "развитии и отдают белым пространство. Белые стараются наказать соперника до "
                    "рокировки."
                ),
                tags=("French_Defense_Rubinstein_Variation",),
            ),
            Situation(
                id="steinitz",
                title="Вариант Стейница (3.Nc3 Nf6 4.e5)",
                description=(
                    "Белые двигают e5 и подкрепляют пешку ходом f4, чёрные контратакуют пешку d4 "
                    "ходом …c5. Игра идёт по линии e и вокруг пункта d4, часто с жертвами на "
                    "королевском фланге."
                ),
                tags=("French_Defense_Steinitz_Variation",),
            ),
            Situation(
                id="attack",
                title="Атака на короля",
                description=(
                    "Задачи французской защиты, где решает игра на королевском фланге: матовые "
                    "конструкции, вскрытые нападения и жертвы ради вскрытия линий."
                ),
                prefixes=(FRENCH_PREFIX,),
                themes=("kingsideAttack",),
            ),
            Situation(
                id="sacrifice",
                title="Жертвы",
                description=(
                    "Задачи французской защиты с жертвами: материал отдаётся, чтобы отвлечь "
                    "защитника, заманить фигуру или вскрыть линию к королю."
                ),
                prefixes=(FRENCH_PREFIX,),
                themes=("sacrifice",),
            ),
        ),
    ),
    Opening(
        id="london",
        title="Лондонская система",
        eco="D00–D02, A45–A48",
        moves="1.d4 + Nf3, Bf4",
        summary=(
            "Лондонская система — дебютная система белых (1.d4 с Nf3, Bf4, e3, c3, Nbd2, Bd3 "
            "и O-O), а не форсированный вариант. Белые строят устойчивую «пирамиду» c3–d4–e3, "
            "рано выводят слона на f4 и борются за e5 и диагональ d3–h7. Чёрные отвечают "
            "…c5/…Qb6, …Bd6/…Nh5 (размен или изгнание слона), …c4 либо зеркальным "
            "…e6/…Bf5. Система подходит позиционным игрокам, ищущим надёжный репертуар; "
            "важно лишь избегать автопилота."
        ),
        ideas=(
            "Расстановка белых: d4, Nf3, Bf4, e3, c3, Nbd2, Bd3, O-O; полезно h3, чтобы на …Nh5 ответить Bh2 и сохранить слона на диагонали b8–h2 (контроль e5).",
            "Атака белых: Ne5 с опорой d4/f4, слон Bd3 целится в h7, Qe2/Qf3/Qh5, f4, переброска ладьи Rf3–h3, g4–g5; когда конь f6 отвлечён — Bxh7+.",
            "Прорывы белых: e3–e4 при …Bd6; c4 и Qb3 против …Bf5 (давление на b7); при …Qb6 — dxc5 или Nc3 с Nb5.",
            "Чёрные: …c5 и …Qb6 давят на d4/b2, …Nc6 и …cxd4; …Bd6/…Nh5 охотятся за слоном f4; …Ne4 может дать вилку на c3/f2.",
            "Чёрные забирают пространство: …c4 с …b5/…Bb7/…Qb6 или зеркальное …e6/…Bf5/…Be7/…O-O.",
            "Move order: ускоренный Лондон — 1.d4 Nf6 2.Bf4 или 1.d4 d5 2.Bf4 (экономит темп, но …c5/…Qb6/…Nh5 сразу); обычный порядок — 2.Nf3 и 3.Bf4.",
        ),
        lines=(
            "1.d4 d5 2.Nf3 Nf6 3.Bf4 e6 4.e3 c5 5.c3 Nc6 6.Nbd2 Bd6 7.Bg3 O-O 8.Bd3 — классическая лондонская (D02)",
            "1.d4 Nf6 2.Nf3 e6 3.Bf4 b6 4.e3 Bb7 5.Bd3 Be7 6.O-O O-O — лондонская против индийской защиты (A46)",
            "1.d4 Nf6 2.Nf3 g6 3.Bf4 Bg7 4.e3 d6 5.Be2 O-O 6.O-O — лондонская с Be2 (A48)",
            "1.d4 d5 2.Bf4 c5 3.e3 Nc6 4.Nf3 — ускоренная лондонская, контргамбит Стейница (D00)",
            "1.d4 d5 2.Bf4 c5 3.dxc5 Nc6 4.e4 Nf6 5.e5 Ne4 — контргамбит Стейница, принятый (D00)",
            "1.d4 Nf6 2.Bf4 c5 3.e3 Nc6 4.c3 — ускоренная лондонская против индийской защиты (A45)",
            "1.d4 Nf6 2.Nf3 d5 3.Bf4 c5 4.e3 Qb6 5.Nc3 — вариант отравленной пешки (D02)",
            "1.d4 Nf6 2.Nf3 e6 3.Bf4 — лондонская против индийской защиты (A46)",
        ),
        situations=(
            Situation(
                id="all",
                title="Все задачи лондонской системы",
                description=(
                    "Любая задача из лондонской системы, включая ускоренную лондонскую и "
                    "лондонскую против индийской защиты."
                ),
                prefixes=LONDON_PREFIXES,
            ),
            Situation(
                id="accelerated",
                title="Ускоренная лондонская (2.Bf4)",
                description=(
                    "Белые выносят слона на f4 вторым ходом (1.d4 Nf6 2.Bf4 или 1.d4 d5 2.Bf4), "
                    "экономя темп. Чёрные сразу отвечают …c5/…Qb6/…Nh5 (контргамбит Стейница), "
                    "зато белые получают более острую игру и нестандартные тактические идеи."
                ),
                tags=(
                    "Queens_Pawn_Game_Accelerated_London_System",
                    "Indian_Defense_Accelerated_London_System",
                ),
            ),
            Situation(
                id="classic",
                title="Классическая лондонская (3.Bf4)",
                description=(
                    "Классический порядок: d4, Nf3, Bf4, e3, c3, Nbd2 и Bd3. Чёрные бьют по d4 "
                    "ходом …c5 и выводят ферзя на b6, белые ищут Ne5, f4 и атаку на короля; "
                    "…Bd6/…Nh5 охотятся за слоном f4."
                ),
                tags=(
                    "Queens_Pawn_Game_London_System",
                    "Indian_Defense_London_System",
                    "London_System",
                ),
            ),
            Situation(
                id="attack",
                title="Атака на короля",
                description=(
                    "Задачи лондонской системы, где решает натиск на королевском фланге: "
                    "конь на e5, слон b1–h7, ферзь на f3/h5, пешечный прорыв f4 или g4–g5."
                ),
                prefixes=LONDON_PREFIXES,
                themes=("kingsideAttack",),
            ),
            Situation(
                id="mates",
                title="Матовые удары",
                description=(
                    "Задачи, где лондонская атака заканчивается матом: Bxh7+ с последующим "
                    "Qh5+ и Ng5, жертвы на h7 и g7 и знакомые матовые конструкции."
                ),
                prefixes=LONDON_PREFIXES,
                themes=("mateIn1", "mateIn2", "mateIn3"),
            ),
            Situation(
                id="sacrifice",
                title="Жертвы",
                description=(
                    "Задачи лондонской системы с жертвами: Bxh7+!!, f4! gxf4 Rf1 или отдача "
                    "пешки ради вскрытия линии к королю."
                ),
                prefixes=LONDON_PREFIXES,
                themes=("sacrifice",),
            ),
            Situation(
                id="trapped",
                title="Ловушки для фигур",
                description=(
                    "Задачи, где фигура соперника (часто слон f4 или конь) попадает в ловушку: "
                    "у неё отнимают поля отхода и выигрывают материал."
                ),
                prefixes=LONDON_PREFIXES,
                themes=("trappedPiece",),
            ),
            Situation(
                id="f7",
                title="Удары по f7/f2",
                description=(
                    "Задачи лондонской системы, где решает удар по слабому пункту f7 (или f2): "
                    "типичная тактика при короле, задержавшемся в центре или не успевшем "
                    "рокироваться."
                ),
                prefixes=LONDON_PREFIXES,
                themes=("attackingF2F7",),
            ),
        ),
    ),
)

OPENING_BY_ID: dict[str, Opening] = {o.id: o for o in OPENINGS}

# Плоский список (id дебюта, ситуация) для построения индекса в SQLite.
INDEXED_SITUATIONS: tuple[tuple[str, Situation], ...] = tuple(
    (opening.id, situation) for opening in OPENINGS for situation in opening.situations
)


def situation_key(opening_id: str, situation_id: str) -> str:
    """Глобально уникальный ключ ситуации для таблиц opening_training/opening_counts."""
    return f"{opening_id}_{situation_id}"


def get_situation(opening_id: str, situation_id: str) -> Situation | None:
    opening = OPENING_BY_ID.get(opening_id)
    if opening is None:
        return None
    return next((s for s in opening.situations if s.id == situation_id), None)
