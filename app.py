# app.py

import sys
import sqlite3
import random
import os
from datetime import datetime
from flask import Flask, render_template, request, session, redirect, url_for, flash
from flask_socketio import SocketIO, join_room, leave_room, emit
from werkzeug.security import generate_password_hash, check_password_hash
# Import Flask-Mail
from flask_mail import Mail, Message

# --- Setup ---
app = Flask(__name__)
app.config['SECRET_KEY'] = 'a-very-very-secret-key-for-final-chat-app'

# --- Flask-Mail Configuration ---
# ⚠️ IMPORTANT: Replace the placeholder values below with your real credentials.
app.config['MAIL_SERVER'] = 'smtp.gmail.com'
app.config['MAIL_PORT'] = 587
app.config['MAIL_USE_TLS'] = True
# 1. Enter your full Gmail address
app.config['MAIL_USERNAME'] = 'my.flask.app.sender@gmail.com'
# 2. Enter your 16-digit Google App Password (NOT your regular password)
app.config['MAIL_PASSWORD'] = 'oikqyrjviiopaqcl'
app.config['MAIL_DEFAULT_SENDER'] = ('Chat App', app.config['MAIL_USERNAME'])

# Initialize Flask-Mail
mail = Mail(app)
# -----------------------------------------

app.config['MAX_CONTENT_LENGTH'] = 12 * 1024 * 1024 # 12 MB
socketio = SocketIO(app, async_mode='threading', max_http_buffer_size=12 * 1024 * 1024)

# --- Database Setup ---
DATABASE = 'chat_app.db'
db_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), DATABASE)

def init_db():
    with sqlite3.connect(db_path) as conn:
        cursor = conn.cursor()
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                room TEXT NOT NULL,
                nickname TEXT NOT NULL,
                message_type TEXT NOT NULL,
                content TEXT NOT NULL,
                filename TEXT,
                filetype TEXT,
                timestamp TEXT NOT NULL
            )
        """)
        conn.commit()
        print("--- Database initialized successfully. ---")

rooms = {}

# --- Helper Functions ---
def get_db_connection():
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn

def print_debug(message):
    print(f"[DEBUG] {message}", file=sys.stderr)

def send_otp_email(email):
    otp = str(random.randint(100000, 999999))
    try:
        msg = Message(
            subject="Your OTP for Chat App",
            recipients=[email],
            body=f"Your one-time password (OTP) is: {otp}"
        )
        mail.send(msg)
        print(f"Successfully sent OTP to {email}")
        return otp
    except Exception as e:
        print(f"Error sending email to {email}: {e}", file=sys.stderr)
        return None

# --- Authentication Routes ---
@app.route('/signup', methods=['GET', 'POST'])
def signup():
    if request.method == 'POST':
        username = request.form.get('username')
        password = request.form.get('password')
        email = request.form.get('email')
        if not username or not password or not email:
            flash('All fields are required.')
            return redirect(url_for('signup'))
        with get_db_connection() as conn:
            user_by_username = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
            user_by_email = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        if user_by_username:
            flash('Username already exists.')
            return redirect(url_for('signup'))
        if user_by_email:
            flash('Email address is already registered.')
            return redirect(url_for('signup'))
        
        otp = send_otp_email(email)
        if otp is None:
            flash('Could not send OTP email. Please check server configuration and credentials.')
            return redirect(url_for('signup'))

        password_hash = generate_password_hash(password, method='pbkdf2:sha256')
        session['signup_data'] = {'username': username, 'email': email, 'password_hash': password_hash}
        session['otp'] = otp
        flash('An OTP has been sent to your email address. Please verify.')
        return redirect(url_for('verify_otp'))
    return render_template('signup.html')

@app.route('/login', methods=['GET', 'POST'])
def login():
    if request.method == 'POST':
        username = request.form.get('username')
        password = request.form.get('password')
        with get_db_connection() as conn:
            user = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if not user or not check_password_hash(user['password_hash'], password):
            flash('Invalid username or password.')
            return redirect(url_for('login'))
        session['user_id'] = user['id']
        session['username'] = user['username']
        return redirect(url_for('select_room'))
    return render_template('login.html')

@app.route('/verify', methods=['GET', 'POST'])
def verify_otp():
    if 'signup_data' not in session:
        return redirect(url_for('signup'))
    if request.method == 'POST':
        user_otp = request.form.get('otp')
        if user_otp == session.get('otp'):
            user_data = session['signup_data']
            with get_db_connection() as conn:
                conn.execute("INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)",
                             (user_data['username'], user_data['email'], user_data['password_hash']))
                conn.commit()
            session.pop('signup_data', None)
            session.pop('otp', None)
            flash('✅ Account created successfully! Please login.')
            return redirect(url_for('login'))
        else:
            flash('Invalid OTP. Please try again.')
    return render_template('verify_otp.html')

@app.route('/forgot_password', methods=['GET', 'POST'])
def forgot_password():
    if request.method == 'POST':
        email = request.form.get('email')
        with get_db_connection() as conn:
            user = conn.execute("SELECT id, email FROM users WHERE email = ?", (email,)).fetchone()
        if user:
            otp = send_otp_email(user['email'])
            if otp is None:
                flash('Could not send OTP email. Please try again later.')
                return redirect(url_for('forgot_password'))
            session['reset_user_id'] = user['id']
            session['otp'] = otp
            flash('An OTP has been sent to your registered email address.')
            return redirect(url_for('reset_verify'))
        else:
            flash('No account found with that email address.')
    return render_template('forgot_password.html')

@app.route('/reset_verify', methods=['GET', 'POST'])
def reset_verify():
    if 'reset_user_id' not in session:
        return redirect(url_for('forgot_password'))
    if request.method == 'POST':
        user_otp = request.form.get('otp')
        if user_otp == session.get('otp'):
            flash('OTP verified. Please set your new password.')
            return redirect(url_for('set_new_password'))
        else:
            flash('Invalid OTP. Please try again.')
    return render_template('reset_verify.html')

@app.route('/set_new_password', methods=['GET', 'POST'])
def set_new_password():
    if 'reset_user_id' not in session:
        return redirect(url_for('forgot_password'))
    if request.method == 'POST':
        password = request.form.get('password')
        confirm_password = request.form.get('confirm_password')
        if not password or password != confirm_password:
            flash('Passwords do not match or are empty.')
            return redirect(url_for('set_new_password'))
        password_hash = generate_password_hash(password, method='pbkdf2:sha256')
        user_id = session['reset_user_id']
        with get_db_connection() as conn:
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (password_hash, user_id))
            conn.commit()
        session.pop('reset_user_id', None)
        session.pop('otp', None)
        flash('✅ Your password has been updated successfully. Please login.')
        return redirect(url_for('login'))
    return render_template('set_new_password.html')

@app.route('/logout')
def logout():
    session.clear()
    flash('You have been logged out.')
    return redirect(url_for('login'))

# --- Main App Routes ---
@app.route('/', methods=['GET', 'POST'])
def select_room():
    if 'user_id' not in session:
        return redirect(url_for('login'))
    if request.method == 'POST':
        room = request.form.get('room')
        if room:
            session['room'] = room
            return redirect(url_for('chat'))
    return render_template('select_room.html')

@app.route('/chat')
def chat():
    if 'user_id' not in session or 'room' not in session:
        return redirect(url_for('select_room'))
    return render_template('chat.html', room=session['room'])

# --- SocketIO Handlers ---
@socketio.on('join')
def on_join(data):
    nickname = session.get('username')
    room_id = data['room']
    if not nickname: return
    join_room(room_id)
    if room_id not in rooms:
        rooms[room_id] = {'users': {}}
    rooms[room_id]['users'][request.sid] = nickname
    print_debug(f"'{nickname}' ({request.sid}) joined room '{room_id}'.")
    with get_db_connection() as conn:
        history = conn.execute("SELECT * FROM messages WHERE room = ? ORDER BY id ASC LIMIT 50", (room_id,)).fetchall()
        emit('load_history', {'history': [dict(row) for row in history]}, to=request.sid)
    emit('status', {'msg': f'{nickname} has joined the room.'}, to=room_id, include_self=False)
    user_list = [{'sid': sid, 'nickname': name} for sid, name in rooms[room_id]['users'].items()]
    emit('update_user_list', {'users': user_list}, to=room_id)

@socketio.on('disconnect')
def on_disconnect():
    nickname = session.get('username')
    room_id = session.get('room')
    if room_id and nickname and room_id in rooms and request.sid in rooms[room_id]['users']:
        del rooms[room_id]['users'][request.sid]
        print_debug(f"'{nickname}' ({request.sid}) left room '{room_id}'.")
        emit('user-disconnected', {'sid': request.sid}, to=room_id)
        emit('status', {'msg': f'{nickname} has left the room.'}, to=room_id)
        user_list = [{'sid': sid, 'nickname': name} for sid, name in rooms[room_id]['users'].items()]
        emit('update_user_list', {'users': user_list}, to=room_id)

@socketio.on('message')
def handle_message(data):
    nickname = session.get('username', 'Anonymous')
    room_id = data['room']
    current_time = datetime.now().strftime("%I:%M %p")
    with get_db_connection() as conn:
        conn.execute("INSERT INTO messages (room, nickname, message_type, content, timestamp) VALUES (?, ?, ?, ?, ?)",
                     (room_id, nickname, 'text', data['msg'], current_time))
        conn.commit()
    emit('message', {'msg': data['msg'], 'nickname': nickname, 'time': current_time}, to=room_id)

@socketio.on('private_message')
def handle_private_message(data):
    recipient_sid = data['recipient_sid']
    sender_nickname = session.get('username', 'Anonymous')
    current_time = datetime.now().strftime("%I:%M %p")
    message_data = {'msg': data['msg'], 'nickname': sender_nickname, 'time': current_time}
    emit('private_message_received', message_data, to=recipient_sid)
    emit('private_message_received', message_data, to=request.sid)

@socketio.on('file_share')
def handle_file_share(data):
    sender_nickname = session.get('username', 'Anonymous')
    current_time = datetime.now().strftime("%I:%M %p")
    room_id = data['room']
    with get_db_connection() as conn:
        conn.execute("INSERT INTO messages (room, nickname, message_type, content, filename, filetype, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)",
                     (room_id, sender_nickname, 'file', data['file'], data['filename'], data.get('filetype'), current_time))
        conn.commit()
    file_data = {'file': data['file'], 'filename': data['filename'], 'filetype': data.get('filetype', 'application/octet-stream'), 'nickname': sender_nickname, 'time': current_time}
    if data.get('recipient_sid'):
        file_data['is_private'] = True
        emit('file_received', file_data, to=data['recipient_sid'])
        emit('file_received', file_data, to=request.sid)
    else:
        file_data['is_private'] = False
        emit('file_received', file_data, to=room_id)

@socketio.on('start_typing')
def handle_start_typing(data):
    nickname = session.get('username', 'Anonymous')
    if data.get('recipient_sid'):
        emit('user_typing', {'nickname': nickname}, to=data['recipient_sid'])
    else:
        emit('user_typing', {'nickname': nickname}, to=data['room'], include_self=False)

@socketio.on('stop_typing')
def handle_stop_typing(data):
    if data.get('recipient_sid'):
        emit('user_stopped_typing', {}, to=data['recipient_sid'])
    else:
        emit('user_stopped_typing', {}, to=data['room'], include_self=False)

# --- WebRTC Signaling Handlers ---
@socketio.on('webrtc-signal')
def handle_webrtc_signal(data):
    print_debug(f"Relaying WebRTC signal from {session.get('username')} to {data['to_sid']}")
    emit('webrtc-signal', {
        'signal': data['signal'],
        'from_sid': request.sid,
        'from_nickname': session.get('username')
    }, to=data['to_sid'])

# --- Start the App ---
if __name__ == '__main__':
    # CORRECTED: I have commented out the database deletion code.
    # This ensures your user data persists between server restarts.
    # You can uncomment it if you need to clear the DB for testing.
    # if os.path.exists(db_path):
    #     print(f"--- Deleting old database at: {db_path} ---") 
    #     os.remove(db_path)
    
    init_db()
    
    print(">>> Server starting...")
    socketio.run(app, host='0.0.0.0', port=5000, debug=True)