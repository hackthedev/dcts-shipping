document.addEventListener("pagechange", e => {
    if (e.detail.page !== "channel-info") return;
    initChannelSettings();
});


let originalChannelInfo;
function initChannelSettings(){
    if(!getUrlParams("id")){
        showSystemMessage({
            title: "Error getting channel infos",
            text: "No channel id provided.",
            type: "error",
        })
        return;
    }

    socket.emit("getChannelInfo", {id: UserManager.getID(), token: UserManager.getToken(), channel: getUrlParams("id")}, async function (response) {
        try{
            console.log(response.data)
            if(response?.error){
                showSystemMessage(
                    {
                        title: "Error getting channel infos",
                        text: response?.error || null,
                        type: "error",
                    }
                )
            }
            else{
                const channel = {
                    name: response.data.name,
                    description: response.data.description ?? ""
                };

                if (response.data.type === "voice") channel.bitrate = response.data.bitrate ?? 128;

                originalChannelInfo = JSON.stringify(channel);
                showChannelSettings(channel);

                // chart shit
                let channels = await getChannelTree(getUrlParams("group"));
                console.log(channels)
                let channelConfigPath = getChannelPathFromGroupConfig(channels, getUrlParams("id"));

                let defaultChannelRoom = `${channelConfigPath.channelId}`;
                if(!defaultChannelRoom) throw new Error("Somehow unable to contruct room string?", defaultChannelRoom)

                let charts = await getRoomCharts(defaultChannelRoom);
                console.log(charts)

                if(charts?.daily){
                    displayGraph("daily", charts.daily)
                }
                if(charts?.hourly){
                    displayGraph("hourly", charts.hourly)
                }
            }
        }
        catch(err){
            console.log("Unable to get Channel Information");
            console.log(err);
        }

    });
}

function showChannelSettings(channel) {
    const container = document.getElementById("channel_settings");
    container.innerHTML = "";

    function update(key, value) {
        channel[key] = value;

        if (checkJsonChanges(channel, originalChannelInfo)) {
            showSaveSettings(() => saveChannelInfo(channel));
        }
    }

    container.appendChild(JsonEditor.getSettingElement(
        channel.name, "Channel Name", "", value => update("name", value)
    ));

    container.appendChild(JsonEditor.getSettingElement(
        channel.description, "Channel Description", "", value => update("description", value)
    ));

    if (channel.bitrate === undefined) return;

    container.insertAdjacentHTML("beforeend", `
        <hr>
        <label for="vc-br">Voice Bitrate</label>
        <div class="vc-range">
            <input id="vc-br" type="range" min="100" max="192" step="1">
            <output for="vc-br"></output> kbps
        </div>
    `);

    const bitrate = container.querySelector("#vc-br");
    const output = container.querySelector("output");

    bitrate.value = channel.bitrate;
    output.value = bitrate.value;

    bitrate.oninput = () => {
        output.value = bitrate.value;
        update("bitrate", bitrate.valueAsNumber);
    };
}
