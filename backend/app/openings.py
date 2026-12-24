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
            "Французская защита — один из самых надёжных ответов на 1.e4. Чёрные сразу "
            "заявляют о центре ходом e6 и ударом d5 нападают на пешку e4. Главная борьба "
            "идёт вокруг пешечной цепи d4–e5 и пункта d4: белые получают пространство и "
            "инициативу на королевском фланге, чёрные — контригру на ферзевом и давление "
            "на центр."
        ),
        ideas=(
            "Белые: строят цепь d4–e5, укрепляют её (c3, Nf3, Bd3) и ищут атаку на короля.",
            "Чёрные: подрывают d4 ходами c5 и Qb6/Nc6, нападают на e5 и меняют активного слона белых.",
            "Светлый слон белых — проблемная фигура: его развивают через Bd2, b3 или разменивают.",
            "Типичные тактические мотивы: жертвы на f7 и g7, вскрытые нападения, связки и матовые атаки.",
        ),
        lines=(
            "3.Nd2 c5 — вариант Тарраша (C03–C09)",
            "3.e5 c5 4.c3 Nc6 5.Nf3 Qb6 — атака, главная линия (C02)",
            "3.Nc3 Bb4 — вариант Вейнваля (C15–C19)",
            "3.Nc3 Nf6 4.Bg5 Be7 5.e5 Nfd7 — классический вариант (C11–C14)",
            "3.Nc3 Nf6 4.e5 Nfd7 5.f4 c5 — вариант Стейница (C11)",
            "3.Nc3 dxe4 4.Nxe4 — вариант Рубинштейна (C10)",
            "3.exd5 exd5 — разменный вариант (C01)",
            "2.d3 d5 3.Nd2 Nf6 4.Ngf3 — королевско-индийская атака (C00)",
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
                    "Белые запирают центр пешкой e5 и защищают её цепью d4–c3. Чёрные подрывают "
                    "центр ходами c5, Nc6 и Qb6, белые ищут игру на королевском фланге и жертвы "
                    "на f7."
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
                    "Белые избегают связки Bb4 и готовят e5 или размен. Чёрные отвечают c5 и давят "
                    "на d4: типичны открытые линии, изолированные пешки и удары по центру."
                ),
                tags=("French_Defense_Tarrasch_Variation",),
            ),
            Situation(
                id="winawer",
                title="Вариант Вейнваля (3.Nc3 Bb4)",
                description=(
                    "Чёрные меняют слона на коня c3 и соглашаются на сдвоенные пешки белых. "
                    "Белые получают пару слонов и инициативу, чёрные — игру на ферзевом фланге; "
                    "борьба часто переходит в жертвы и матовые атаки."
                ),
                tags=("French_Defense_Winawer_Variation",),
            ),
            Situation(
                id="classical",
                title="Классический вариант (3.Nc3 Nf6 4.Bg5)",
                description=(
                    "Белые выставляют слона на g5 и давят на коня f6, чёрные надёжно защищают "
                    "короля и ищут контригру в центре. Типичны связки, подрывы цепи и атаки с "
                    "жертвами."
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
                    "ходом c5. Игра идёт по линии e и вокруг пункта d4, часто с жертвами на "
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
        eco="D00–D02",
        moves="1.d4 + Nf3, Bf4",
        summary=(
            "Лондонская система — универсальное построение белых: d4, Nf3 и Bf4 с последующими "
            "e3, c3, Bd3, Nbd2 и рокировкой. Белые сразу получают надёжный центр и активного "
            "слона на f4, а затем разыгрывают типовой план атаки: Ne5, f4, Rf3–h3, Qf3/Qh5 и "
            "прорыв e4."
        ),
        ideas=(
            "Белые: треугольник d4–e3–c3, слон f4 вне пешечной цепи, конь на e5, переброска ладьи f1–f3–h3.",
            "Чёрные: ...c5 и ...Qb6 бьют по d4 и b2, ...Nh5 и ...Bd6 разменивают или оттесняют слона f4.",
            "Пешечный прорыв e4 (или f4) вскрывает позицию, когда чёрный король уже рокирован.",
            "Типичные тактические мотивы: матовые атаки на королевском фланге, жертвы на h7/g7, ловушки для слона f4.",
        ),
        lines=(
            "1.d4 d5 2.Bf4 — ускоренная лондонская система (D00)",
            "1.d4 Nf6 2.Bf4 — ускоренная лондонская против индийской защиты (D00)",
            "1.d4 d5 2.Nf3 Nf6 3.Bf4 e6 4.e3 c5 5.c3 Nc6 6.Nbd2 Bd6 7.Bg3 — классическая лондонская (D02)",
            "1.d4 Nf6 2.Nf3 e6 3.Bf4 — лондонская против индийской защиты (A48)",
            "1.d4 Nf6 2.Nf3 d5 3.Bf4 c5 4.e3 Qb6 — вариант отравленной пешки (D02)",
            "1.d4 Nf6 2.Nf3 g6 3.Bf4 — лондонская против «староиндийской» (D02)",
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
                    "Белые выносят слона на f4 вторым ходом, экономя темп. Игра получается более "
                    "острой: чёрные пытаются использовать задержку с Nf3, а белые — быстрый "
                    "пешечный натиск и нестандартные тактические идеи."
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
                    "ходом c5 и выводят ферзя на b6, белые ищут Ne5, f4 и атаку на короля."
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
                    "батарея ферзь + слон f4, конь на e5 и пешечные прорывы."
                ),
                prefixes=LONDON_PREFIXES,
                themes=("kingsideAttack",),
            ),
            Situation(
                id="mates",
                title="Матовые удары",
                description=(
                    "Задачи, где лондонская атака заканчивается матом: жертвы на h7 и g7, "
                    "вскрытые шахи и знакомые матовые конструкции."
                ),
                prefixes=LONDON_PREFIXES,
                themes=("mateIn1", "mateIn2", "mateIn3"),
            ),
            Situation(
                id="sacrifice",
                title="Жертвы",
                description=(
                    "Задачи лондонской системы с жертвами: материал отдаётся ради вскрытия "
                    "линий к королю или отвлечения защитника."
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
                    "типичная тактика при короле, задержавшемся в центре."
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
