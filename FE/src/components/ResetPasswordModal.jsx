import React, { useState } from 'react';
import api from '../services/api';
import { useLanguage } from '../context/LanguageContext';

function ResetPasswordModal({ isOpen, onClose, userId, username }) {
  const { t } = useLanguage();
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api.put(`/auth/users/${userId}/password`, { newPassword });
      alert(t('resetPasswordSuccess'));
      onClose();
      setNewPassword('');
    } catch (error) {
      alert(`${t('resetPasswordFail')}: ` + (error.response?.data || error.message));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000
    }}>
      <div className="modal-content" style={{
        background: 'white', padding: '2rem', borderRadius: '12px', width: '90%', maxWidth: '400px', position: 'relative'
      }}>
        <button onClick={onClose} style={{
          position: 'absolute', top: '10px', right: '10px', background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer'
        }}>&times;</button>
        
        <h2>{t('resetPassword')}</h2>
        <p style={{ marginBottom: '1rem', color: '#666' }}>{t('resettingPasswordFor')} <strong>{username}</strong></p>

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label>{t('newPassword')}</label>
            <input 
              type="password" 
              value={newPassword} 
              onChange={(e) => setNewPassword(e.target.value)} 
              minLength={8}
              maxLength={72}
              required 
              style={{ width: '100%', padding: '0.5rem' }}
            />
          </div>
          <div style={{ marginTop: '1.5rem', display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
            <button type="button" onClick={onClose} className="btn btn-secondary">{t('cancel')}</button>
            <button type="submit" disabled={loading} className="btn btn-danger">
              {loading ? t('resetting') : t('resetPassword')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default ResetPasswordModal;
