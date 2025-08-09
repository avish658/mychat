// static/js/webrtc.js

// Using a public STUN server from Google.
const ICE_SERVERS = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
    ],
};

let localStream;
let remoteStream;
let peerConnection;
let isCaller;
let remoteUserSid;
let remoteUserNickname;

const videoCallContainer = document.getElementById('video-call-container');
const localVideo = document.getElementById('local-video');
const remoteVideo = document.getElementById('remote-video');
const remoteVideoNicknameEl = document.getElementById('remote-video-nickname');
const hangupBtn = document.getElementById('hangup-btn');

hangupBtn.addEventListener('click', hangUp);

/**
 * Initializes the WebRTC connection process.
 * @param {string} targetSid - The Socket.IO session ID of the user to call.
 * @param {string} targetNickname - The nickname of the user to call.
 * @param {boolean} isInitiator - True if this client is starting the call.
 */
async function initWebRTC(targetSid, targetNickname, isInitiator) {
    try {
        // Get access to the user's camera and microphone
        localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        localVideo.srcObject = localStream;
    } catch (error) {
        console.error("Error accessing media devices.", error);
        alert("Could not access your camera and microphone. Please check permissions.");
        return;
    }

    remoteUserSid = targetSid;
    remoteUserNickname = targetNickname;
    isCaller = isInitiator;

    // Show the video call UI
    videoCallContainer.classList.remove('hidden');
    remoteVideoNicknameEl.textContent = `Call with ${remoteUserNickname}`;

    // Create the RTCPeerConnection
    createPeerConnection();

    // If this client is the one initiating the call, create and send an offer
    if (isInitiator) {
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
        // Send the offer to the other user via the signaling server
        socket.emit('webrtc-signal', {
            to_sid: remoteUserSid,
            signal: { type: 'offer', sdp: peerConnection.localDescription },
        });
    }
}

/**
 * Creates and configures the RTCPeerConnection object.
 */
function createPeerConnection() {
    peerConnection = new RTCPeerConnection(ICE_SERVERS);

    // Add local stream tracks to the connection so they can be sent to the other peer
    localStream.getTracks().forEach(track => {
        peerConnection.addTrack(track, localStream);
    });

    // Set up event listener for when the remote stream is added
    peerConnection.ontrack = event => {
        if (event.streams && event.streams[0]) {
            remoteVideo.srcObject = event.streams[0];
        }
    };

    // Set up event listener for ICE candidates
    // These are network candidates that need to be sent to the other peer
    peerConnection.onicecandidate = event => {
        if (event.candidate) {
            socket.emit('webrtc-signal', {
                to_sid: remoteUserSid,
                signal: { type: 'candidate', candidate: event.candidate },
            });
        }
    };
}

/**
 * Handles incoming WebRTC signaling messages from the server.
 * @param {object} data - The signaling data from the other peer.
 */
async function handleSignalingData(data) {
    const { signal, from_sid, from_nickname } = data;

    // If we are not in a call yet, and we receive an offer, it's an incoming call
    if (signal.type === 'offer' && !peerConnection) {
        const wantsToAccept = confirm(`${from_nickname} is calling you. Do you want to answer?`);
        if (wantsToAccept) {
            await initWebRTC(from_sid, from_nickname, false); // Initialize as the receiver
        } else {
            // Optionally, send a 'reject' signal
            return;
        }
    }

    // Process the signal
    switch (signal.type) {
        case 'offer':
            await peerConnection.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            const answer = await peerConnection.createAnswer();
            await peerConnection.setLocalDescription(answer);
            socket.emit('webrtc-signal', {
                to_sid: remoteUserSid,
                signal: { type: 'answer', sdp: peerConnection.localDescription },
            });
            break;
        case 'answer':
            await peerConnection.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            break;
        case 'candidate':
            if (peerConnection.remoteDescription) { // Only add candidates after remote description is set
                await peerConnection.addIceCandidate(new RTCIceCandidate(signal.candidate));
            }
            break;
    }
}

/**
 * Ends the video call and cleans up resources.
 */
function hangUp() {
    // Close the peer connection
    if (peerConnection) {
        peerConnection.close();
        peerConnection = null;
    }

    // Stop all local media tracks
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
        localStream = null;
    }

    // Clean up UI
    videoCallContainer.classList.add('hidden');
    localVideo.srcObject = null;
    remoteVideo.srcObject = null;
    remoteUserSid = null;
    remoteUserNickname = null;
}

/**
 * Cleans up the call if the other user disconnects.
 * @param {string} disconnectedSid - The SID of the user who disconnected.
 */
function handleRemoteUserHangup(disconnectedSid) {
    if (disconnectedSid === remoteUserSid) {
        alert(`${remoteUserNickname} has left the call.`);
        hangUp();
    }
}
