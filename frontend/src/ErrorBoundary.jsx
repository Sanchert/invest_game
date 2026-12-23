import { Component } from 'react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // Лог в консоль — чтобы при белом экране можно было посмотреть причину
    console.error('UI crashed:', error, info);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          height: '100vh', gap: '16px', padding: '20px',
          fontFamily: 'sans-serif', textAlign: 'center',
          color: '#16264A', background: '#f1f5f9',
        }}>
          <h1 style={{ margin: 0 }}>Что-то пошло не так</h1>
          <p style={{ color: '#5B6785', maxWidth: '500px', margin: 0 }}>
            Произошла ошибка интерфейса. Нажмите кнопку, чтобы перезагрузить страницу.
            Сессия и данные игры сохранены.
          </p>
          <button
            onClick={this.handleReload}
            style={{
              padding: '12px 24px', borderRadius: '8px', border: 'none',
              background: '#f59e0b', color: '#fff', fontWeight: 700,
              fontSize: '1rem', cursor: 'pointer',
            }}
          >
            Перезагрузить
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
