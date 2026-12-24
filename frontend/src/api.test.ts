import { describe, expect, it } from 'vitest';
import { describeError } from './api';

describe('describeError', () => {
  it('сетевую ошибку TypeError переводит в русское сообщение с подсказкой про backend', () => {
    const message = describeError(new TypeError('Failed to fetch'), 'Не удалось загрузить задачу');
    expect(message).toContain('Не удалось загрузить задачу');
    expect(message).toContain('нет связи с сервером');
    expect(message).toContain('backend');
    expect(message).not.toContain('Failed to fetch');
  });

  it('ошибку сервера с русским detail добавляет после fallback', () => {
    const message = describeError(
      new Error('Нет задач для выбранных параметров'),
      'Не удалось загрузить задачу',
    );
    expect(message).toBe('Не удалось загрузить задачу: Нет задач для выбранных параметров');
  });

  it('неизвестное значение возвращает fallback', () => {
    expect(describeError('boom', 'Не удалось загрузить задачу')).toBe('Не удалось загрузить задачу');
    expect(describeError(new Error(''), 'Не удалось загрузить задачу')).toBe(
      'Не удалось загрузить задачу',
    );
  });
});
