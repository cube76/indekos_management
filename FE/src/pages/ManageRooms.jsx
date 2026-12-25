import React, { useCallback, useEffect, useState } from 'react';
import api from '../services/api';
import { formatCurrency, formatInputPrice } from '../utils/format';
import Modal from '../components/Modal';
import { useLanguage } from '../context/LanguageContext';

const MAX_PRICE_INT = 2147483647;

function ManageRooms() {
  const { t } = useLanguage();
  const [rooms, setRooms] = useState([]);
  const [activeTab, setActiveTab] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [roomForm, setRoomForm] = useState({
    id: null,
    room_number: '',
    building_name: '',
    price: ''
  });

  const fetchRooms = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/rooms');
      const sortedRooms = [...res.data].sort((a, b) => {
        const nameA = a.building_name || '';
        const nameB = b.building_name || '';
        if (nameA < nameB) return -1;
        if (nameA > nameB) return 1;
        return (a.room_number || '').localeCompare(b.room_number || '', undefined, {
          numeric: true,
          sensitivity: 'base'
        });
      });
      setRooms(sortedRooms);
    } catch (error) {
      console.error('Failed to load rooms', error);
      alert(`${t('loadDataFail')}: ` + (error.response?.data || error.message));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    fetchRooms();
  }, [fetchRooms]);

  const openEditRoom = (room) => {
    const rawPrice = room.price !== null && room.price !== undefined
      ? Math.trunc(Number(room.price))
      : '';
    setRoomForm({
      id: room.id,
      room_number: room.room_number || '',
      building_name: room.building_name || t('unassigned'),
      price: Number.isNaN(rawPrice) ? '' : rawPrice
    });
    setIsModalOpen(true);
  };

  const closeModal = () => {
    if (isSubmitting) return;
    setIsModalOpen(false);
    setRoomForm({ id: null, room_number: '', building_name: '', price: '' });
  };

  const handlePriceChange = (e) => {
    const digits = e.target.value.replace(/\D/g, '');
    setRoomForm((prev) => ({
      ...prev,
      price: digits === '' ? '' : Number(digits)
    }));
  };

  const handleSavePrice = async (e) => {
    if (e) e.preventDefault();
    if (isSubmitting || !roomForm.id) return;

    const numericPrice = roomForm.price === '' ? NaN : Number(roomForm.price);
    if (!Number.isInteger(numericPrice) || numericPrice < 0 || numericPrice > MAX_PRICE_INT) {
      alert(t('invalidPriceError'));
      return;
    }

    setIsSubmitting(true);
    try {
      await api.updateRoomPrice(roomForm.id, numericPrice);
      setIsModalOpen(false);
      setRoomForm({ id: null, room_number: '', building_name: '', price: '' });
      await fetchRooms();
    } catch (error) {
      alert(`${t('saveRoomFail')}: ` + (error.response?.data || error.message));
    } finally {
      setIsSubmitting(false);
    }
  };

  const buildings = Object.keys(
    rooms.reduce((acc, room) => {
      const name = room.building_name || t('unassigned');
      acc[name] = true;
      return acc;
    }, {})
  ).sort();

  const currentTab = activeTab && buildings.includes(activeTab) ? activeTab : buildings[0];
  const buildingRooms = currentTab
    ? rooms.filter((r) => (r.building_name || t('unassigned')) === currentTab)
    : [];

  return (
    <div className="container">
      <h1>{t('manageRooms')}</h1>

      {loading ? (
        <div className="spinner-container">
          <div className="spinner"></div>
        </div>
      ) : buildings.length === 0 ? (
        <div className="card">
          <p style={{ color: 'var(--text-secondary)', textAlign: 'center', padding: '1rem 0' }}>
            {t('noRoomsFound')}
          </p>
        </div>
      ) : (
        <>
          {/* Building Tabs */}
          <div
            style={{
              display: 'flex',
              gap: '1rem',
              borderBottom: '2px solid #e2e8f0',
              marginBottom: '2rem',
              overflowX: 'auto'
            }}
          >
            {buildings.map((buildingName) => {
              const isActive = currentTab === buildingName;
              return (
                <button
                  key={buildingName}
                  onClick={() => setActiveTab(buildingName)}
                  style={{
                    padding: '0.75rem 1.5rem',
                    background: 'none',
                    border: 'none',
                    borderBottom: isActive ? '3px solid var(--primary-color)' : '3px solid transparent',
                    color: isActive ? 'var(--primary-color)' : 'var(--text-secondary)',
                    fontWeight: isActive ? 'bold' : 'normal',
                    cursor: 'pointer',
                    fontSize: '1rem',
                    textTransform: 'capitalize',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {buildingName}
                </button>
              );
            })}
          </div>

          <div className="card">
            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>{t('room')}</th>
                    <th>{t('price')}</th>
                    <th>{t('status')}</th>
                    <th>{t('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {buildingRooms.map((r) => (
                    <tr key={r.id}>
                      <td>{r.room_number}</td>
                      <td>{formatCurrency(r.price)}</td>
                      <td>
                        <span
                          className={`status-badge ${
                            r.status === 'filled' ? 'status-filled' : 'status-empty'
                          }`}
                        >
                          {r.status === 'filled' ? t('filled') : t('empty')}
                        </span>
                      </td>
                      <td>
                        <button
                          className="btn btn-secondary"
                          style={{ padding: '0.25rem 0.75rem' }}
                          onClick={() => openEditRoom(r)}
                        >
                          {t('edit')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <Modal
        isOpen={isModalOpen}
        title={t('editRoomPrice')}
        onClose={closeModal}
        onConfirm={handleSavePrice}
        confirmText={t('save')}
        isLoading={isSubmitting}
      >
        <form onSubmit={handleSavePrice}>
          <div className="form-group">
            <label>{t('roomNumber')}</label>
            <input
              type="text"
              value={roomForm.room_number}
              disabled
              style={{ backgroundColor: '#f1f5f9', color: 'var(--text-secondary)', cursor: 'not-allowed' }}
            />
          </div>
          <div className="form-group">
            <label>{t('building')}</label>
            <input
              type="text"
              value={roomForm.building_name}
              disabled
              style={{ backgroundColor: '#f1f5f9', color: 'var(--text-secondary)', cursor: 'not-allowed' }}
            />
          </div>
          <div className="form-group">
            <label>{t('price')}</label>
            <input
              type="text"
              inputMode="numeric"
              value={formatInputPrice(roomForm.price)}
              onChange={handlePriceChange}
              autoFocus
              required
            />
            <small style={{ color: 'var(--text-secondary)', display: 'block', marginTop: '0.35rem' }}>
              {t('onlyPriceEditableNote')}
            </small>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default ManageRooms;
