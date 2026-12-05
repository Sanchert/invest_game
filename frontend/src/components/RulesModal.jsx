import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import './RulesModal.css';

export default function RulesModal({ isOpen, onClose }) {
  useEffect(() => {
    const handleEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  // Блокируем прокрутку страницы под модалкой
  useEffect(() => {
    if (isOpen) document.body.style.overflow = 'hidden';
    else document.body.style.overflow = 'unset';
    return () => { document.body.style.overflow = 'unset'; };
  }, [isOpen]);

  if (!isOpen) return null;

  // Используем createPortal, чтобы вынести модалку прямо в body
  return createPortal(
    <div className="rules-overlay" onClick={onClose}>
      <div className="rules-content" onClick={(e) => e.stopPropagation()}>
        
        <div className="rules-header">
          <h2>Как играть</h2>
          <button className="rules-close" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>

        <div className="rules-body">
          <h3>Цель игры</h3>
          <p>Заработать как можно больше денег к концу игры, инвестируя в стартапы.</p>
          
          <h3>Механика</h3>
          <p>Игра состоит из ходов. На каждом ходу вы можете покупать и продавать акции. Цена акций меняется в зависимости от новостей.</p>
          
          <h3>Инсайдерская информация</h3>
          <p>Иногда вы можете купить секретную новость, которая предскажет рост или падение акций в следующем ходу.</p>
        </div>

        <div className="rules-footer">
          <button className="rules-btn" onClick={onClose}>Понятно</button>
        </div>

      </div>
    </div>,
    document.body  // Рендерим прямо в body
  );
}