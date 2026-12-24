import React from 'react';
import { useLanguage } from '../context/LanguageContext';

const Modal = ({ isOpen, title, children, onClose, onConfirm, confirmText, confirmColor = 'primary', isLoading = false }) => {
  const { t } = useLanguage();
  if (!isOpen) return null;

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <h3>{title}</h3>
          <button onClick={onClose} className="close-btn" disabled={isLoading}>&times;</button>
        </div>
        <div className="modal-body">
          {children}
        </div>
        <div className="modal-footer">
          <button onClick={onClose} className="btn btn-secondary" disabled={isLoading}>{t('cancel')}</button>
          {onConfirm && (
            <button 
                onClick={onConfirm} 
                className={`btn btn-${confirmColor}`} 
                disabled={isLoading}
            >
              {isLoading ? t('processing') : (confirmText || t('confirm'))}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default Modal;
