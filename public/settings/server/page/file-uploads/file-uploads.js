var setting_localFsLimit = document.getElementById("localUploadLimit");
var saveButton = document.getElementById("settings_profile_save");

var localUploadLimit;

var serverconfigName;
var serverconfigDesc;

document.addEventListener("pagechange", e => {
    console.log(e.detail.page);
    if (e.detail.page !== "file-uploads") return;

    initFileUploads();
});


function initFileUploads(){

    socket.emit("checkPermission", {id: UserManager.getID(), token: UserManager.getToken(), permission: "manageUploads" }, function (response) {

        if(response.permission == "denied"){
            window.location.href = window.location.origin + "/settings/server";
        }
        else{
            document.getElementById("pagebody").style.display = "block";
        }
    });


    socket.emit("getServerInfo", {id: UserManager.getID(), token: UserManager.getToken() }, function (response) {

        console.log(response);

        localUploadLimit = response.maxUploadStorageMb;

        setting_localFsLimit = document.getElementById("localUploadLimit");
        saveButton = document.getElementById("settings_profile_save");

        // Max Local Storage in MB
        setting_localFsLimit.value = localUploadLimit;
    });
}

function updatePreview(){

    try{

        if(setting_localFsLimit.value != localUploadLimit
        ){
            saveButton.style.display = "block";
        }
        else{
            saveButton.style.display = "none";
        }

    }
    catch(e){
        console.log(e);
    }

}


function saveSettings(){
    try{

        socket.emit("saveMediaSettings", { id: UserManager.getID(), token: UserManager.getToken(),
                                        maxLocalUpload: setting_localFsLimit.value
        }, function (response) {

            alert(response.msg);
            console.log(response);
        });
    }
    catch(error){
        alert("Error while trying to save settings: " + error);
        return;
    }
}
