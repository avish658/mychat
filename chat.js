// static/js/chat.js

document.addEventListener('DOMContentLoaded', (event) => {
    // Note: 'nickname' and 'room' are global constants defined in chat.html
    const socket = io();
    let currentChat = { type: 'group', target: room, target_sid: null };

    const messagesUl = document.getElementById('messages');
    const messageInput = document.getElementById('input');
    const chatHeader = document.getElementById('chat-with');
    const backBtn = document.getElementById('back-to-group');
    const emojiBtn = document.getElementById('emoji-btn');
    const fileBtn = document.getElementById('file-btn');
    const fileInput = document.getElementById('file-input');
    const emojiPicker = document.getElementById('emoji-picker');
    let typingTimer;

    // --- Socket Event Handlers ---
    socket.on('connect', () => socket.emit('join', { 'room': room, 'nickname': nickname }));
    socket.on('load_history', (data) => {
        messagesUl.innerHTML = '';
        data.history.forEach(msg => {
            if (msg.message_type === 'text') addMessage(msg, 'group');
            else if (msg.message_type === 'file') addFileMessage(msg);
        });
        messagesUl.scrollTop = messagesUl.scrollHeight;
    });

    socket.on('message', data => addMessage(data, 'group'));
    socket.on('private_message_received', data => addMessage(data, 'private'));
    socket.on('file_received', data => addFileMessage(data));
    socket.on('status', addStatusMessage);
    socket.on('update_user_list', updateUserList);
    socket.on('user_typing', data => showTyping(data.nickname));
    socket.on('user_stopped_typing', clearTyping);

    // NEW: Listen for WebRTC signals from the server
    socket.on('webrtc-signal', handleSignalingData);
    // NEW: Listen for remote user disconnection
    socket.on('user-disconnected', data => handleRemoteUserHangup(data.sid));

    // --- Emojis Setup ---
    const emojis = ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇', '🙂', '🙃', '😉', '😌', '😍', '🥰', '😘', '😋', '😛', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🤩', '🥳', '😏', '😒', '😞', '😔', '😟', '😕', '🙁', '🥺', '😳', '😥', '😭', '😱', '😖', '😠', '😡', '🤬', '🤯', '🤔', '🤗', '🤫', '🤭', '😂', '👍', '👎', '❤️', '💔', '🙏', '🙌', '👀', '🔥', '✨', '🎉', '💯'];
    emojis.forEach(emoji => {
        const span = document.createElement('span');
        span.textContent = emoji;
        span.onclick = () => { messageInput.value += emoji; emojiPicker.style.display = 'none'; messageInput.focus(); };
        emojiPicker.appendChild(span);
    });

    // --- Event Listeners ---
    document.getElementById('form').addEventListener('submit', handleFormSubmit);
    fileBtn.onclick = () => fileInput.click();
    fileInput.addEventListener('change', handleFileSelect);
    emojiBtn.onclick = () => { emojiPicker.style.display = emojiPicker.style.display === 'grid' ? 'none' : 'grid'; };
    messageInput.addEventListener('input', handleTyping);
    backBtn.addEventListener('click', switchToGroupChat);

    // --- Core Functions ---
    function handleFormSubmit(e) {
        e.preventDefault();
        if (!messageInput.value.trim()) return;
        const messageData = { msg: messageInput.value, room: room };
        if (currentChat.type === 'private') {
            messageData.recipient_sid = currentChat.target_sid;
            socket.emit('private_message', messageData);
        } else {
            socket.emit('message', messageData);
        }
        messageInput.value = '';
        socket.emit('stop_typing', { room: room, recipient_sid: currentChat.target_sid });
        emojiPicker.style.display = 'none';
    }

    function handleFileSelect(e) {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) { alert('File is too large! Maximum size is 10MB.'); return; }
        const reader = new FileReader();
        reader.onload = function(event) {
            const fileData = { file: event.target.result, filename: file.name, filetype: file.type, room: room };
            if (currentChat.type === 'private') { fileData.recipient_sid = currentChat.target_sid; }
            socket.emit('file_share', fileData);
        };
        reader.readAsDataURL(file);
        e.target.value = '';
    }

    function handleTyping() {
        clearTimeout(typingTimer);
        socket.emit('start_typing', { room: room, recipient_sid: currentChat.target_sid });
        typingTimer = setTimeout(() => socket.emit('stop_typing', { room: room, recipient_sid: currentChat.target_sid }), 2000);
    }

    function createMessageItem(data, type) {
        const item = document.createElement('li');
        const content = document.createElement('span');
        content.className = 'message-content';
        const time = document.createElement('span');
        time.className = 'message-time';
        time.textContent = data.time || data.timestamp;

        // Add sender's name to the message
        const sender = document.createElement('strong');
        sender.textContent = data.nickname;
        content.appendChild(sender);

        const messageText = document.createElement('span');
        messageText.textContent = `: ${data.msg || data.content}`;
        content.appendChild(messageText);
        
        item.appendChild(content);
        item.appendChild(time);
        item.classList.add(data.nickname === nickname ? 'my-message' : 'other-message');
        if (type === 'private') item.classList.add('private-message');
        return item;
    }

    function addMessage(data, type) {
        const item = createMessageItem(data, type);
        messagesUl.appendChild(item);
        item.scrollIntoView({ behavior: "smooth" });
    }
    
    function addFileMessage(data) {
        const item = createMessageItem(data, data.is_private ? 'private' : 'group');
        const content = item.querySelector('.message-content');
        content.innerHTML = `<strong>${data.nickname}:</strong>`;
        const fileData = data.file || data.content;
        const filename = data.filename;
        const filetype = data.filetype;
        if (filetype.startsWith('image/')) {
            const img = document.createElement('img');
            img.src = fileData;
            img.alt = filename;
            img.className = 'image-preview';
            content.appendChild(img);
        }
        const attachment = document.createElement('div');
        attachment.className = 'file-attachment';
        const downloadLink = document.createElement('a');
        downloadLink.href = fileData;
        downloadLink.download = filename;
        downloadLink.textContent = `Download ${filename}`;
        attachment.appendChild(downloadLink);
        content.appendChild(attachment);
        messagesUl.appendChild(item);
        item.scrollIntoView({ behavior: "smooth" });
    }

    function addStatusMessage(data) {
        const item = document.createElement('li');
        item.textContent = data.msg;
        item.classList.add('system-message');
        messagesUl.appendChild(item);
    }
    
    function updateUserList(data) {
        const userList = document.getElementById('user-list');
        userList.innerHTML = '';
        data.users.forEach(user => {
            if (user.nickname === nickname) return; // Don't show yourself in the list
            const item = document.createElement('li');
            item.innerHTML = `<span class="online-dot"></span> ${user.nickname}`;
            
            // NEW: Add a video call button for each user
            const callBtn = document.createElement('button');
            callBtn.className = 'call-btn';
            callBtn.textContent = '📞';
            callBtn.onclick = (e) => {
                e.stopPropagation(); // Prevent switching to private chat
                initWebRTC(user.sid, user.nickname, true); // Start the call as the initiator
            };
            item.appendChild(callBtn);

            item.onclick = () => switchToPrivateChat(user.nickname, user.sid);
            userList.appendChild(item);
        });
    }
    
    function switchToPrivateChat(targetNickname, targetSid) {
        currentChat = { type: 'private', target: targetNickname, target_sid: targetSid };
        chatHeader.textContent = `Private Chat with: ${targetNickname}`;
        backBtn.style.display = 'inline';
        messagesUl.innerHTML = '';
        addStatusMessage({msg: `This is a private chat with ${targetNickname}. Messages are not stored.`});
    }

    function switchToGroupChat() {
        currentChat = { type: 'group', target: room, target_sid: null };
        chatHeader.textContent = `Group Chat: ${room}`;
        backBtn.style.display = 'none';
        messagesUl.innerHTML = '';
        socket.emit('join', { 'room': room, 'nickname': nickname });
    }

    function showTyping(typingUser) {
        if (currentChat.type === 'group' || (currentChat.type === 'private' && currentChat.target === typingUser)) {
            document.getElementById('typing-indicator').textContent = `${typingUser} is typing...`;
        }
    }
    function clearTyping() { document.getElementById('typing-indicator').textContent = ''; }
});
