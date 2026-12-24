from dataclasses import dataclass


@dataclass(frozen=True)
class Motif:
    id: str
    title: str
    description: str


@dataclass(frozen=True)
class Difficulty:
    id: str
    title: str
    min_rating: int
    max_rating: int


# Порядок приёмов — по убыванию числа решающих задач в базе Lichess.
MOTIFS: list[Motif] = [
    Motif(
        "fork",
        "Вилка",
        "Одна фигура одновременно нападает на две цели — одну из них соперник не успевает спасти.",
    ),
    Motif(
        "pin",
        "Связка",
        "Фигура не может уйти с линии атаки: за ней стоит более ценная фигура или король.",
    ),
    Motif(
        "discoveredAttack",
        "Вскрытое нападение",
        "Уходящая фигура открывает линию для другой своей фигуры, которая создаёт угрозу.",
    ),
    Motif(
        "deflection",
        "Отвлечение",
        "Защитника важного поля или фигуры заставляют уйти — часто ценой жертвы.",
    ),
    Motif(
        "attraction",
        "Завлечение",
        "Фигуру соперника вынуждают встать на неудачное поле, где её можно использовать для решающего удара.",
    ),
    Motif(
        "hangingPiece",
        "Незащищённая фигура",
        "Фигура соперника осталась без защиты — её можно забрать.",
    ),
    Motif(
        "backRankMate",
        "Мат на последней горизонтали",
        "Король заперт своими же фигурами на крайней линии — тяжёлая фигура ставит мат.",
    ),
    Motif(
        "skewer",
        "Сквозной удар",
        "Линейная атака пробивает фигуру соперника насквозь: за ней на той же линии стоит более ценная цель.",
    ),
    Motif(
        "discoveredCheck",
        "Вскрытый шах",
        "Уходящая фигура открывает линию для шаха, а сама тем временем создаёт вторую угрозу.",
    ),
    Motif(
        "trappedPiece",
        "Ловушка для фигуры",
        "У фигуры соперника отнимают все поля отхода, и она гибнет.",
    ),
]

MOTIF_IDS: tuple[str, ...] = tuple(m.id for m in MOTIFS)

DIFFICULTIES: list[Difficulty] = [
    Difficulty("easy", "Лёгкая", 600, 1299),
    Difficulty("medium", "Средняя", 1300, 1899),
    Difficulty("hard", "Сложная", 1900, 3299),
]

DIFFICULTY_BY_ID: dict[str, Difficulty] = {d.id: d for d in DIFFICULTIES}

ANY_MOTIF = "any"
ANY_MOTIF_TITLE = "Все приёмы"

WINNING_THEMES: frozenset[str] = frozenset({"advantage", "crushing", "mate"})
MIN_POPULARITY = 80
MIN_PLAYS = 20
MAX_EXCLUDE = 20

# Произвольный диапазон рейтинга задач (для выбора рейтинга в интерфейсе)
MIN_RATING = 400
MAX_RATING = 3300
CUSTOM_DIFFICULTY = "custom"


def difficulty_for_range(min_rating: int, max_rating: int) -> str:
    """id сложности, если диапазон в точности совпадает с её границами, иначе 'custom'."""
    for difficulty in DIFFICULTIES:
        if difficulty.min_rating == min_rating and difficulty.max_rating == max_rating:
            return difficulty.id
    return CUSTOM_DIFFICULTY


def validate_rating_range(min_rating: int, max_rating: int) -> None:
    if not (MIN_RATING <= min_rating <= max_rating <= MAX_RATING):
        raise ValueError(
            f"Некорректный диапазон рейтинга: {min_rating}–{max_rating}. "
            f"Нужно {MIN_RATING} ≤ от ≤ до ≤ {MAX_RATING}"
        )
