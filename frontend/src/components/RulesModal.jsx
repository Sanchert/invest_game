import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import './RulesModal.css';
import { useT } from '../strings.js';

export default function RulesModal({ isOpen, onClose }) {
  const t = useT();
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
          <h2>{t('rulesModal')}</h2>
          <button className="rules-close" onClick={onClose} aria-label={t('rules.close')}>✕</button>
        </div>

        <div className="rules-body">
          <h3>{t('rules.objective')}</h3>
          <p>{t('rules.objectiveText')}</p>
          
          <h3>{t('rules.mechanics')}</h3>
          <p>{t('rules.mechanicsText')}</p>
          
          <h3>{t('rules.insider')}</h3>
          <p>{t('rules.insiderText')}</p>
        </div>

        <div className="rules-footer">
          <button className="rules-btn" onClick={onClose}>{t('rules.gotIt')}</button>
        </div>

      </div>
    </div>,
    document.body  // Рендерим прямо в body
  );
}